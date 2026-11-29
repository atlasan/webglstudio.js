// Runs inside WebGLStudio after CORE has loaded its normal imports.
export async function prepareEditor() {
    function expect(condition, message) {
        if (!condition) throw new Error(message);
    }

    const scene = LS.GlobalScene;
    const response = await fetch('fixtures/legacy-scene.json');
    expect(response.ok, 'Could not load the legacy scene');
    scene.clear();
    scene.configure(await response.json());

    const [component] = scene.findNodeComponents(LS.Components.GraphComponent);
    const [fx] = scene.findNodeComponents(LS.Components.FXGraphComponent);
    const graph = component.graph;
    const watch = graph.findNodesByType('basic/watch')[0];
    let updates = 0;
    const onExecute = watch.onExecute;
    watch.onExecute = function (...args) {
        updates += 1;
        return onExecute.apply(this, args);
    };
    LEvent.trigger(scene, LS.EVENT.UPDATE, 1 / 60);
    expect(updates === 1 && watch.getInputData(0) === 42, 'One scene update should run the legacy graph once');

    const reopened = new LS.Components.GraphComponent(component.serialize());
    reopened.runGraph();
    expect(reopened.graph.findNodesByType('basic/watch')[0].getInputData(0) === 42, 'Inline graph failed after save/reopen');

    const filename = 'fixtures/legacy-logic.GRAPH.json';
    const path = LS.RM.path;
    LS.RM.setPath('.');
    try {
        await new Promise((resolve, reject) => LS.RM.load(filename, null, resolve, false, () => reject(new Error('External GraphCode failed to load'))));
    } finally {
        LS.RM.setPath(path);
    }
    const external = new LS.Components.GraphComponent({ enabled: true, from_file: true, filename });
    external.runGraph();
    expect(external.graph.findNodesByType('basic/watch')[0].getInputData(0) === 42, 'External graph failed to run');
    const reloadedCode = new LS.GraphCode(external.graphcode.getDataToStore());
    expect(reloadedCode.extra.label === 'External logic graph' && reloadedCode.getProperty('gain').value === 2,
        'External GraphCode metadata failed after save/reopen');

    const reopenedFx = new LS.Components.FXGraphComponent(fx.serialize());
    expect(reopenedFx.render_node.isOutputConnected(0), 'The reopened FX graph lost its frame link');
    const texture = new GL.Texture(4, 4, { pixel_data: new Uint8Array(64).fill(255) });
    LS.RM.registerResource(':legacy-compat-texture', texture);
    reopenedFx.render_node._color_texture = ':legacy-compat-texture';
    const { width, height } = gl.canvas;
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    reopenedFx.graph.runStep(1, true);
    const pixel = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    expect(pixel.every((value) => value === 255), 'Legacy FX graph failed to draw its texture');

    const widget = new GraphWidget();
    document.body.append(widget.root);
    widget.editInstanceGraph(component);
    widget.graphcanvas.resize(600, 400);
    widget.graphcanvas.draw(true, true);
    const runStep = Array.from(widget.top_widgets.root.querySelectorAll('button'))
        .find((button) => button.textContent.trim() === 'Run Step');
    expect(runStep, 'The graph editor should expose Run Step');
    const constant = graph.findNodesByType('basic/const')[0];
    constant.setProperty('value', 57);
    runStep.click();
    expect(watch.getInputData(0) === 57, 'GraphWidget Run Step did not use the edited value');

    const reopenedScene = new LS.Scene();
    reopenedScene.configure(JSON.parse(JSON.stringify(scene.serialize())));
    const [savedComponent] = reopenedScene.findNodeComponents(LS.Components.GraphComponent);
    savedComponent.runGraph();
    const reopenedValue = savedComponent.graph.findNodesByType('basic/watch')[0].getInputData(0);
    expect(reopenedValue === 57, 'The edited graph lost its value when the scene was saved and reopened');

    const target = new LS.SceneNode('Drop target');
    scene.root.addChild(target);
    const transfer = new DataTransfer();
    transfer.setData('type', 'SceneNode');
    transfer.setData('uid', target.uid);
    widget.canvas.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, clientX: 230, clientY: 90, cancelable: true }));
    const dropped = graph.findNodesByType('scene/node').find((node) => node.properties.node_id === target.uid);
    expect(dropped?.getNode() === target, 'GraphWidget drop did not bind the right scene object');

    function checkInspector(canvas, host) {
        let calls = 0;
        host.inspector = { inspect: (node) => { if (node === watch) calls += 1; } };
        const fallback = canvas.showShowNodePanel;
        canvas.showShowNodePanel = () => { throw new Error('Unexpected fallback node panel'); };
        try {
            canvas.processNodeDblClicked(watch);
        } finally {
            canvas.showShowNodePanel = fallback;
            host.inspector = null;
        }
        expect(calls === 1, 'Double-click should open one host inspector');
    }

    checkInspector(widget.graphcanvas, widget);
    const shaders = ShadersModule.graphcanvas;
    // Use the same attach/draw/detach path as the Shaders tab.
    shaders.setCanvas(gl.canvas, true);
    try {
        shaders.setGraph(graph);
        checkInspector(shaders, ShadersModule);
        const measuredWidth = shaders.ctx.measureText('Const Number').width;
        expect(Number.isFinite(measuredWidth) && measuredWidth > 0, 'Shared WebGL canvas could not measure a node title');
        shaders.draw(true, true);
    } finally {
        shaders.setGraph(null);
        shaders.setCanvas(null, true);
    }

    const keyNode = LiteGraph.createNode('basic/watch');
    graph.add(keyNode);
    widget.graphcanvas.selectNode(keyNode);
    widget.canvas.tabIndex = 0;
    widget.canvas.focus();
    expect(document.activeElement === widget.canvas, 'GraphWidget canvas did not receive focus');
    window.verifyGraphKeyboard = () => {
        expect(!graph.getNodeById(keyNode.id), 'Delete did not remove the selected graph node');
        widget.graphcanvas.setGraph(null);
        widget.graphcanvas.stopRendering();
        widget.root.remove();
        delete window.verifyGraphKeyboard;
        return { sceneUpdate: 42, externalGraph: 42, editedGraph: 57, reopenedGraph: reopenedValue, fxPixel: Array.from(pixel) };
    };
    return true;
}
