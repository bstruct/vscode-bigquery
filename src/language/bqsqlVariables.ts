import * as vscode from 'vscode';

export const SETTING_VARIABLES = 'vscode-bigquery.variables';

/** `${name}` */
const VARIABLE = /\$\{([A-Za-z_][\w.-]*)\}/g;

/**
 * What matters to find variables in a query:
 *  1. comments and triple-quoted strings - never changed. JavaScript UDF bodies are usually
 *     triple-quoted and `${x}` has its own meaning there
 *  2. strings - known variables are replaced, others are just text
 *  3. anything else, including `backtick` names - all variables must be known
 */
const SCANNER = new RegExp([
    /(--[^\n]*|#[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"""(?:\\[\s\S]|[^\\])*?(?:"""|$)|'''(?:\\[\s\S]|[^\\])*?(?:'''|$))/,
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/,
    /(`[^`]*`|\$\{[A-Za-z_][\w.-]*\})/,
].map(c => c.source).join('|'), 'g');

export interface MissingVariable {
    name: string;
    /** offsets in the original text */
    start: number;
    end: number;
}

export interface ResolvedQuery {
    text: string;
    missing: MissingVariable[];
    /** Converts a range of the resolved text into the original text. Variables are never split. */
    toOriginalRange(start: number, end: number): [start: number, end: number];
}

export type Variables = { [name: string]: unknown };

const valueOf = (variables: Variables, name: string): string | undefined => {
    const value = Object.prototype.hasOwnProperty.call(variables, name) ? variables[name] : undefined;
    return ['string', 'number', 'boolean'].includes(typeof value) ? String(value) : undefined;
};

export function resolveQuery(sql: string, variables: Variables): ResolvedQuery {

    const missing: MissingVariable[] = [];
    const replaced: { start: number, end: number, resolvedStart: number, resolvedEnd: number }[] = [];
    let text = '';
    let last = 0;

    for (const token of sql.matchAll(SCANNER)) {
        if (token[1] !== undefined) { continue; }
        const isString = token[2] !== undefined;

        for (const match of token[0].matchAll(VARIABLE)) {
            const start = token.index! + match.index!;
            const end = start + match[0].length;
            const value = valueOf(variables, match[1]);
            if (value === undefined) {
                if (!isString) { missing.push({ name: match[1], start, end }); }
                continue;
            }
            text += sql.substring(last, start);
            replaced.push({ start, end, resolvedStart: text.length, resolvedEnd: text.length + value.length });
            text += value;
            last = end;
        }
    }
    text += sql.substring(last);

    /** Original range of a single character. */
    const locate = (offset: number): [number, number] => {
        let shift = 0;
        for (const r of replaced) {
            if (offset < r.resolvedStart) { break; }
            if (offset < r.resolvedEnd) { return [r.start, r.end]; }
            shift = r.end - r.resolvedEnd;
        }
        return [offset + shift, offset + shift + 1];
    };

    return {
        text,
        missing,
        toOriginalRange: (start, end) => [locate(start)[0], locate(Math.max(start, end - 1))[1]],
    };
}

/** Resolves the variables of a table name. Undefined if any is not known. */
export function resolveTableName(name: string, variables: Variables): string | undefined {
    const resolved = name.replace(VARIABLE, (match, variable) => valueOf(variables, variable) ?? match);
    return resolved.includes('${') ? undefined : resolved;
}

/** Variables from the settings that apply to the file (user, workspace and folder). */
export function getVariables(uri: vscode.Uri | undefined): Variables {
    //the settings of a notebook cell are the ones of its notebook
    const notebook = uri?.scheme === 'vscode-notebook-cell'
        ? vscode.workspace.notebookDocuments.find(n => n.getCells().some(c => c.document.uri.toString() === uri.toString()))
        : undefined;
    return vscode.workspace.getConfiguration(undefined, notebook?.uri ?? uri ?? null).get<Variables>(SETTING_VARIABLES) ?? {};
}

export function missingVariablesMessage(missing: MissingVariable[]): string {
    const names = [...new Set(missing.map(c => '${' + c.name + '}'))];
    return `${names.join(', ')} not defined in the setting "${SETTING_VARIABLES}".`;
}

/**
 * Runs `action` on the text with the variables replaced by plain identifiers,
 * for tools that don't know the `${name}` syntax.
 */
export function withVariablesAsIdentifiers(sql: string, action: (sql: string) => string): string {
    const found: string[] = [];
    const result = action(sql.replace(VARIABLE, match => `__bqvar${found.push(match) - 1}__`));
    return result.replace(/__bqvar(\d+)__/g, (match, index) => found[Number(index)] ?? match);
}

/** Names of the variables, offered after typing `${`. */
export class BqsqlVariablesCompletionItemProvider implements vscode.CompletionItemProvider {

    provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] {
        const line = document.lineAt(position.line).text;
        const typed = /\$\{([\w.-]*)$/.exec(line.substring(0, position.character));
        if (!typed) { return []; }

        const rest = /^[\w.-]*\}?/.exec(line.substring(position.character))![0];
        const range = new vscode.Range(position.translate(0, -typed[1].length), position.translate(0, rest.length));

        return Object.entries(getVariables(document.uri)).map(([name, value]) => {
            const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Variable);
            item.detail = String(value);
            item.insertText = `${name}}`;
            item.filterText = name;
            item.range = { inserting: range, replacing: range };
            item.sortText = `0${name}`;
            return item;
        });
    }
}
