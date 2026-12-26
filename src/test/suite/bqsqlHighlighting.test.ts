import * as assert from 'assert';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { BqsqlDocumentSemanticTokensProvider } from '../../language/bqsqlDocumentSemanticTokensProvider';
import { tokenize } from '../../language/bqsqlTsParser';

const procedure = (quote: string) => `CREATE OR REPLACE PROCEDURE mqh_test.my_procedure_name()
OPTIONS (
    description = ${quote}
        This is the first line, it's got a "quote".
        New lines are preserved.
    ${quote}
)
BEGIN
    /* it's a comment */
    DECLARE my_variable STRING;
    SET my_variable = 'Hello, World!';
END;`;

// Issue #88
suite('bqsql highlighting', () => {

	for (const quote of ['"""', `'''`]) {
		for (const eol of ['\n', '\r\n']) {
			test(`tokens after a ${quote} string keep their position (${JSON.stringify(eol)})`, () => {
				const sql = procedure(quote).replace(/\n/g, eol);
				const lines = sql.split(eol);
				const tokens = tokenize(sql);
				assert.strictEqual(tokens.filter(c => c.type === 'string').length, 2);
				for (const token of tokens.filter(c => !c.value.includes('\n'))) {
					assert.strictEqual(lines[token.line].substring(token.startChar, token.endChar), token.value);
				}
			});
		}
	}

	test('semantic tokens stay inside their line and cover the whole string', async () => {
		const document = await vscode.workspace.openTextDocument({ language: 'bqsql', content: procedure('"""') });
		const { data } = (await new BqsqlDocumentSemanticTokensProvider().provideDocumentSemanticTokens(document, new vscode.CancellationTokenSource().token))!;
		const texts: string[] = [];
		let line = 0, char = 0;
		for (let i = 0; i < data.length; i += 5) {
			char = data[i] === 0 ? char + data[i + 1] : data[i + 1];
			line += data[i];
			assert.ok(char + data[i + 2] <= document.lineAt(line).text.length, `line ${line}`);
			texts.push(document.lineAt(line).text.substring(char, char + data[i + 2]));
		}
		for (const expected of ['"""', '        New lines are preserved.', '    """', 'SET', `'Hello, World!'`]) {
			assert.ok(texts.includes(expected), `${expected} in ${JSON.stringify(texts)}`);
		}
	});

	test('the grammar closes triple-quoted strings and block comments', async () => {
		const uri = vscode.Uri.file(path.join(os.tmpdir(), `highlighting-${process.pid}.bqsql`));
		await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(procedure('"""')));
		try {
			const tokens: { c: string, t: string }[] = await vscode.commands.executeCommand('_workbench.captureSyntaxTokens', uri);
			const scope = (text: string) => tokens.find(c => c.c.includes(text))?.t ?? '';
			assert.match(scope('New lines are preserved'), /string\.quote\.triple/);
			assert.match(scope(`it's a comment`), /comment\.block/);
			assert.doesNotMatch(scope('DECLARE'), /string|comment/);
			assert.match(scope('Hello, World!'), /string\.quote\.single/);
			assert.doesNotMatch(scope('END;'), /string|comment/);
		} finally {
			await vscode.workspace.fs.delete(uri);
		}
	});
});
