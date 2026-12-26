import * as assert from 'assert';
import * as vscode from 'vscode';
import * as extension from '../../extension';
import { commandRunQuery } from '../../extensionCommands';
import { Authentication } from '../../services/authentication';
import { BigQueryClient } from '../../services/bigqueryClient';
import { QueryResultsVisualizationType } from '../../services/queryResultsVisualizationType';
import { ResultsRender } from '../../services/resultsRender';
import { QueryResultsSerializer } from '../../tableResultsPanel/queryResultsSerializer';
import { ResultsGridRender } from '../../tableResultsPanel/resultsGridRender';
import { LocalMemento } from './localMemento';

// Results panel lifecycle (issue #92). Real webviews, no BigQuery access.
suite('Query results panel', () => {

	const originals: [any, string, any][] = [];
	const patch = (target: any, name: string, value: any) => {
		originals.push([target, name, target[name]]);
		target[name] = value;
	};

	let globalState: LocalMemento;
	let mapping: Map<string, ResultsRender>;
	let sent: { type: string, text: string | undefined, delivered: boolean }[];
	let warnings: string[];
	let queries: string[];
	let onQuery: (query: string) => Promise<void>;

	const run = () => commandRunQuery.call({ globalState, queryResultsWebviewMapping: mapping });
	const results = () => sent.filter(c => c.type === 'execute_query');
	const resultTabs = () => vscode.window.tabGroups.all.flatMap(c => c.tabs).filter(c => (c.input as any)?.viewType?.endsWith('bigquery-query-results'));
	const until = async (condition: () => boolean) => {
		for (let i = 0; i < 200 && !condition(); i++) { await new Promise(r => setTimeout(r, 50)); }
		assert.ok(condition(), `timeout waiting for ${condition}`);
	};
	const openEditor = async (content: string) =>
		vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'bqsql', content }), vscode.ViewColumn.One);
	const restoredPanel = (uuid: string) => vscode.window.createWebviewPanel(
		'bigquery-query-results', `Visualization: test | ${uuid}`,
		{ viewColumn: vscode.ViewColumn.Two, preserveFocus: true }, { enableScripts: true, retainContextWhenHidden: true });

	setup(async () => {
		globalState = new LocalMemento();
		mapping = new Map();
		sent = [];
		warnings = [];
		queries = [];
		onQuery = async () => { };

		const extensionUri = vscode.extensions.getExtension('bstruct.vscode-bigquery')!.extensionUri;
		patch(extension, 'getExtensionUri', () => extensionUri);
		patch(Authentication, 'getDefaultProjectId', async () => 'test-project');
		patch(BigQueryClient.prototype, 'getProjectId', async () => 'test-project');
		patch(BigQueryClient.prototype, 'getToken', async () => 'test-token');
		patch(BigQueryClient.prototype, 'runQuery', async (query: string) => {
			queries.push(query);
			await onQuery(query);
			return { metadata: { id: query } };
		});
		patch(vscode.window, 'showWarningMessage', async (message: string) => { warnings.push(message); return undefined; });

		const postMessage = ResultsGridRender.prototype.postMessage;
		patch(ResultsGridRender.prototype, 'postMessage', async function (this: ResultsGridRender, message: any) {
			const delivered = await postMessage.call(this, message);
			sent.push({ type: message.requestType, text: message.job?.id ?? message.error?.message, delivered });
			return delivered;
		});

		await vscode.commands.executeCommand('workbench.action.closeAllEditors');
	});

	teardown(() => {
		while (originals.length > 0) {
			const [target, name, value] = originals.pop()!;
			target[name] = value;
		}
	});

	test('a closed panel is forgotten and the next run opens a new one', async () => {
		await openEditor('SELECT 1');
		await run();
		assert.deepStrictEqual(results(), [{ type: 'execute_query', text: 'SELECT 1', delivered: true }]);

		await vscode.window.tabGroups.close(resultTabs());
		await until(() => mapping.size === 0);

		await run();
		assert.strictEqual(results().length, 2);
		assert.ok(results()[1].delivered);
		assert.strictEqual(resultTabs().length, 1);
	});

	test('a panel restored without state shows a message and can be reused', async () => {
		const editor = await openEditor('SELECT 2');
		const uuid = 'abcd1234';
		const panel = restoredPanel(uuid);
		await globalState.update('queryResultsMapping', [{ uuid, textEditorUriString: editor.document.uri.toString(), visualizationType: QueryResultsVisualizationType.table }]);

		await new QueryResultsSerializer(globalState, mapping).deserializeWebviewPanel(panel, undefined);
		await until(() => sent.some(c => c.type === 'error' && c.delivered));

		const grid = mapping.get(uuid)!.resultsGridRender!;
		await run();
		assert.strictEqual(mapping.get(uuid)!.resultsGridRender, grid);
		assert.deepStrictEqual(results(), [{ type: 'execute_query', text: 'SELECT 2', delivered: true }]);

		panel.dispose();
		await until(() => mapping.size === 0);
		assert.strictEqual(await grid.postClear(), false);
		grid.reveal(undefined, true); // must not throw
	});

	test('a panel that does not receive messages is replaced', async () => {
		await openEditor('SELECT 3');
		await run();
		const [[uuid, { resultsGridRender: dead }]] = [...mapping];
		patch((dead as any), 'postMessage', async () => false);

		await run();

		assert.notStrictEqual(mapping.get(uuid)!.resultsGridRender, dead);
		assert.strictEqual(results().length, 2);
		assert.ok(results()[1].delivered);
		await until(() => resultTabs().length === 1);
		assert.ok(mapping.has(uuid), 'closing the replaced panel must not forget the new one');
	});

	test('closing the panel while the query is submitted warns the user', async () => {
		await openEditor('SELECT 4');
		onQuery = async () => {
			await vscode.window.tabGroups.close(resultTabs());
			await until(() => mapping.size === 0);
		};
		await run();
		assert.strictEqual(queries.length, 1);
		assert.strictEqual(warnings.length, 1);
	});

	test('an older query does not replace the results of a newer one', async () => {
		const editor = await openEditor('SELECT 5');
		await run();

		let release: () => void = () => { };
		onQuery = query => query === 'SELECT 5' ? new Promise(r => { release = r; }) : Promise.resolve();
		const slow = run();
		await until(() => queries.length === 2);

		await vscode.window.showTextDocument(editor.document, vscode.ViewColumn.One);
		await vscode.window.activeTextEditor!.edit(e => e.insert(new vscode.Position(0, 8), '5'));
		await run();
		release();
		await slow;

		assert.deepStrictEqual(results().map(c => c.text), ['SELECT 5', 'SELECT 55']);
	});

	test('warns when there is no active SQL editor', async () => {
		await run();
		assert.strictEqual(queries.length, 0);
		assert.strictEqual(warnings.length, 1);
	});
});
