import * as vscode from 'vscode';
import { QueryResultsMappingService } from '../services/queryResultsMappingService';
import { ResultsRender } from '../services/resultsRender';
import { ResultsGridRender } from './resultsGridRender';
import { getBigQueryClient } from '../extensionCommands';
import { ResultsGridRenderRequestV2Type } from './resultsGridRenderRequestV2';

export class QueryResultsSerializer implements vscode.WebviewPanelSerializer {

    private globalState: vscode.Memento;
    private queryResultsWebviewMapping: Map<string, ResultsRender>;

    constructor(globalState: vscode.Memento, queryResultsWebviewMapping: Map<string, ResultsRender>) {
        this.globalState = globalState;
        this.queryResultsWebviewMapping = queryResultsWebviewMapping;
    }

    async deserializeWebviewPanel(webviewPanel: vscode.WebviewPanel, state: any): Promise<void> {

        const uuid = webviewPanel.title.substring(webviewPanel.title.length - 8);
        console.log(`[vscode-bigquery] deserialize query results panel title="${webviewPanel.title}" uuid=${uuid} stateKeys=${Object.keys(state || {}).join(',')}`);

        const resultsGridRender = new ResultsGridRender(webviewPanel);

        QueryResultsMappingService.registerResultsGridRender(this.globalState, this.queryResultsWebviewMapping, uuid, webviewPanel, resultsGridRender);

        //not awaited: vscode waits for this method before it finishes restoring the panel
        restoreResults(resultsGridRender, state)
            .catch(error => console.error('[vscode-bigquery] restore query results failed', error));
    }
}

const restoreResults = async function (resultsGridRender: ResultsGridRender, state: any): Promise<void> {

    const request = resultsGridRender.beginRequest();

    //a query can be executed in this panel while the previous results are being restored
    if (!await resultsGridRender.render() || !resultsGridRender.isCurrentRequest(request)) {
        return;
    }

    //there is no state when the panel was left open without ever showing results
    const { jobId, projectId, location } = state || {};
    if (!jobId || !projectId || !location) {
        await resultsGridRender.postError({ message: 'The previous results could not be restored. Run the query again.' });
        return;
    }

    await resultsGridRender.postClear();

    try {
        const bqClient = await getBigQueryClient();
        const token = await bqClient.getToken();
        const [job] = await bqClient.getJob({ jobId, location, projectId }).get();

        if (resultsGridRender.isCurrentRequest(request)) {
            await resultsGridRender.postMessage({
                requestType: ResultsGridRenderRequestV2Type.executeQuery,
                projectId: projectId,
                token: token,
                job: job.metadata,
                error: null
            });
        }
    } catch (error) {
        if (resultsGridRender.isCurrentRequest(request)) {
            await resultsGridRender.postError(error);
        }
    }
};
