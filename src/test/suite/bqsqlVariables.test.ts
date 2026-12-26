import * as assert from 'assert';
import * as vscode from 'vscode';
import { BqsqlDiagnostics } from '../../language/bqsqlDiagnostics';
import { BqsqlFormattingProvider } from '../../language/bqsqlFormattingProvider';
import { BqsqlTsParser } from '../../language/bqsqlTsParser';
import { BqsqlVariablesCompletionItemProvider, resolveQuery, resolveTableName } from '../../language/bqsqlVariables';
import { Authentication } from '../../services/authentication';
import { BigQueryClient } from '../../services/bigqueryClient';
import { commandRunQuery } from '../../extensionCommands';
import { getPageSize } from '../../tableResultsPanel/pageSize';
import { LocalMemento } from './localMemento';

const configuration = () => vscode.workspace.getConfiguration('vscode-bigquery');
const variables = { dataset: 'my_dataset', table: 'orders', max: 10, 'env.name': 'dev' };

// Issues #69 and #40
suite('Variables and page size', () => {

	const originals: [any, string, any][] = [];
	const patch = (target: any, name: string, value: any) => {
		originals.push([target, name, target[name]]);
		target[name] = value;
	};
	const open = async (content: string) =>
		(await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'bqsql', content }), vscode.ViewColumn.One)).document;

	setup(() => configuration().update('variables', variables, vscode.ConfigurationTarget.Global));

	teardown(async () => {
		while (originals.length > 0) {
			const [target, name, value] = originals.pop()!;
			target[name] = value;
		}
		await configuration().update('variables', undefined, vscode.ConfigurationTarget.Global);
		await configuration().update('page-size', undefined, vscode.ConfigurationTarget.Global);
	});

	test('replaces known variables', () => {
		const query = resolveQuery("SELECT '${env.name}' FROM `p.${dataset}.t_${table}` JOIN ${dataset}.${table} LIMIT ${max}", variables);
		assert.strictEqual(query.text, "SELECT 'dev' FROM `p.my_dataset.t_orders` JOIN my_dataset.orders LIMIT 10");
		assert.deepStrictEqual(query.missing, []);
	});

	test('comments and triple-quoted strings are not changed', () => {
		for (const sql of [
			'-- it\'s ${dataset} ${nope}\n# ${dataset}\n/* ${dataset}\n${nope} */ SELECT 1',
			'CREATE TEMP FUNCTION f(x STRING) RETURNS STRING LANGUAGE js AS r"""return `a ${dataset} \' ${x}`;""";',
			"SELECT '''${dataset}\n${x}'''",
		]) {
			const query = resolveQuery(sql, variables);
			assert.strictEqual(query.text, sql);
			assert.deepStrictEqual(query.missing, []);
		}
	});

	test('unknown variables are reported, except inside strings', () => {
		const sql = 'SELECT "${nope}", \'it\\\'s ${nope}\' FROM ${dataset}.${other} JOIN `${toString}.t`';
		const query = resolveQuery(sql, variables);
		assert.deepStrictEqual(query.missing.map(c => c.name), ['other', 'toString']);
		assert.strictEqual(sql.substring(query.missing[0].start, query.missing[0].end), '${other}');
	});

	test('a quote inside a backtick name or a string is not confused with a string', () => {
		assert.strictEqual(resolveQuery('SELECT `it\'s`, "--", ${max}, \'a\'', variables).text, 'SELECT `it\'s`, "--", 10, \'a\'');
	});

	test('maps positions back to the original text', () => {
		const sql = 'SELECT a FROM ${dataset}.${table} WHERE bad = 1';
		const query = resolveQuery(sql, variables);
		const original = (text: string) => {
			const start = query.text.indexOf(text);
			return sql.substring(...query.toOriginalRange(start, start + text.length));
		};
		assert.strictEqual(original('SELECT'), 'SELECT');
		assert.strictEqual(original('bad'), 'bad');
		assert.strictEqual(original('der'), '${table}');
		assert.strictEqual(original('FROM my_data'), 'FROM ${dataset}');
	});

	test('table names with variables are recognised', () => {
		for (const [sql, expected] of [
			['SELECT * FROM ${dataset}.${table} o', '${dataset}.${table}'],
			['SELECT * FROM `p.${dataset}.t_${table}` o', 'p.${dataset}.t_${table}'],
			['SELECT * FROM ${dataset}.t_${table}_x o', '${dataset}.t_${table}_x'],
		]) {
			const [ref] = BqsqlTsParser.extractTableRefs(sql);
			assert.strictEqual(ref.fullName, expected);
			assert.strictEqual(ref.alias, 'o');
		}
		assert.strictEqual(resolveTableName('${dataset}.${table}', variables), 'my_dataset.orders');
		assert.strictEqual(resolveTableName('${dataset}.${nope}', variables), undefined);
	});

	test('formatting keeps the variables', async () => {
		const document = await open("select a from ${dataset}.t_${table} where x='${env.name}' limit ${max}");
		const [edit] = new BqsqlFormattingProvider().provideDocumentFormattingEdits(document, { tabSize: 2, insertSpaces: true });
		assert.strictEqual(edit.newText.replace(/\s+/g, ' '), "SELECT a FROM ${dataset}.t_${table} WHERE x = '${env.name}' LIMIT ${max}");
	});

	test('suggests the variables after ${', async () => {
		const document = await open('SELECT * FROM ${da}.x');
		const items = new BqsqlVariablesCompletionItemProvider().provideCompletionItems(document, new vscode.Position(0, 18));
		assert.ok(items.some(c => c.label === 'dataset' && c.insertText === 'dataset}'));
		assert.strictEqual(document.getText((items[0].range as any).replacing), 'da}');
		assert.deepStrictEqual(new BqsqlVariablesCompletionItemProvider().provideCompletionItems(document, new vscode.Position(0, 5)), []);
	});

	test('runs the resolved query, and does not run it with unknown variables', async () => {
		const queries: string[] = [];
		const errors: string[] = [];
		patch(Authentication, 'getDefaultProjectId', async () => 'test-project');
		patch(BigQueryClient.prototype, 'getProjectId', async () => 'test-project');
		patch(BigQueryClient.prototype, 'getToken', async () => 'test-token');
		patch(BigQueryClient.prototype, 'runQuery', async (query: string) => { queries.push(query); return { metadata: {} }; });
		patch(vscode.window, 'showErrorMessage', async (message: string) => { errors.push(message); return undefined; });
		const grid = { beginRequest: () => 1, isCurrentRequest: () => true, reveal: () => { }, render: async () => true, postClear: async () => true, postMessage: async () => true };
		const mapping: any = { get: () => ({ resultsGridRender: grid }), set: () => { }, delete: () => { } };
		const run = () => commandRunQuery.call({ globalState: new LocalMemento(), queryResultsWebviewMapping: mapping });

		await open('SELECT * FROM ${dataset}.${table}');
		await run();
		assert.deepStrictEqual(queries, ['SELECT * FROM my_dataset.orders']);

		await open('SELECT * FROM ${dataset}.${nope}');
		await run();
		assert.strictEqual(queries.length, 1);
		assert.match(errors[0], /\$\{nope\}/);
	});

	test('diagnostics are placed in the original text', async () => {
		const validated: string[] = [];
		patch(Authentication, 'getDefaultProjectId', async () => 'test-project');
		patch(BigQueryClient.prototype, 'validateQuery', async (query: string) => {
			validated.push(query);
			return query.includes('bad')
				? [null, { errors: [{ reason: 'invalidQuery', message: `Unrecognized name: bad at [2:${query.split('\n')[1].indexOf('bad') + 1}]` }] }]
				: [null, { errors: [{ reason: 'notFound', message: 'Not found: Table p:my_dataset.orders was not found in location EU' }] }];
		});
		const collection = vscode.languages.createDiagnosticCollection('test');
		const context: any = { subscriptions: [] };
		const highlighted = async (sql: string) => {
			const document = await open(sql);
			BqsqlDiagnostics.subscribeToDocumentChanges(context, collection);
			for (let i = 0; i < 100 && !collection.get(document.uri)?.length; i++) { await new Promise(r => setTimeout(r, 20)); }
			return collection.get(document.uri)!.map(c => document.getText(c.range));
		};
		try {
			assert.deepStrictEqual(await highlighted('SELECT *\nFROM ${dataset}.${table} WHERE bad = 1'), ['bad =']);
			assert.deepStrictEqual(await highlighted('SELECT *\nFROM ${dataset}.${table}'), ['${dataset}.${table}']);
			const count = validated.length;
			assert.deepStrictEqual(await highlighted('SELECT * FROM ${dataset}.${nope}'), ['${nope}']);
			assert.strictEqual(validated.length, count);
		} finally {
			context.subscriptions.forEach((c: vscode.Disposable) => c.dispose());
			collection.dispose();
		}
	});

	test('page size', async () => {
		assert.strictEqual(getPageSize(), 50);
		for (const [value, expected] of [[200, 200], [5000, 1000], [0, 50], ['abc', 50]]) {
			await configuration().update('page-size', value, vscode.ConfigurationTarget.Global);
			assert.strictEqual(getPageSize(), expected);
		}
	});
});
