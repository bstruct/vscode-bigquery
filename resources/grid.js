// https://developer.mozilla.org/en-US/docs/WebAssembly/Rust_to_wasm#using_the_package_on_the_web

import init, { get_web_components_list, register_custom_element, on_window_message_received } from "../dist/grid_render.js";

const p = init().then(() => {

    let webComponentsList = get_web_components_list();

    for (let index = 0; index < webComponentsList.length; index++) {
        const elementName = webComponentsList[index];

        window.customElements.define(elementName, class extends HTMLElement {
            connectedCallback() {
                // console.log(elementName);
                register_custom_element(elementName, this);
            }
        });
    }

});

window.addEventListener('external_message', on_window_message_received);

// pass along the messsage but guarantees that the custom elements are loaded
window.addEventListener('message', async event => {

    // console.log('on message: \n ' + JSON.stringify(event.data));

    await p;
    let e = new MessageEvent("external_message", { data: event.data });
    window.dispatchEvent(e);

});

// set state
if (!vscode) { vscode = acquireVsCodeApi(); }
function setState(str){
    console.log('state to set: ' + str);
    let obj = JSON.parse(str);
    vscode.setState(obj);
}

document.setState = setState;

// only now messages sent by the extension are guaranteed to be received
vscode.postMessage({ command: 'load_complete' });
