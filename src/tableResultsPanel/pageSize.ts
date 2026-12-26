import * as vscode from 'vscode';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 1000;

/** Rows per page in the results grid. The value in the settings file can be anything. */
export function getPageSize(): number {
    const value = Number(vscode.workspace.getConfiguration('vscode-bigquery').get('page-size'));
    if (!Number.isFinite(value) || value < 1) {
        return DEFAULT_PAGE_SIZE;
    }
    return Math.min(Math.floor(value), MAX_PAGE_SIZE);
}
