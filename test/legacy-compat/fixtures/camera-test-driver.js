(() => {
    const camera = window.cameraFixture = {requests: [], tracks: [], denyNext: false, holdNext: false};
    navigator.mediaDevices.getUserMedia = async ({audio, video}) => {
        camera.requests.push({audio, facing: video.facingMode});
        if (camera.denyNext) {
            camera.denyNext = false;
            throw new DOMException('Simulated denied capture', 'NotAllowedError');
        }
        if (camera.holdNext) {
            camera.holdNext = false;
            await new Promise((resolve) => { camera.release = resolve; });
        }
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 32;
        const context = canvas.getContext('2d');
        const draw = () => {
            context.fillStyle = video.facingMode === 'environment' ? '#437ed2' : '#c74036';
            context.fillRect(0, 0, 32, 32);
            context.fillStyle = camera.accent ? '#e8b843' : '#4fbc83';
            context.fillRect(32, 0, 32, 32);
        };
        draw();
        const stream = canvas.captureStream(20);
        const track = stream.getVideoTracks()[0];
        camera.tracks.push(track);
        const timer = setInterval(() => {
            if (track.readyState === 'ended') clearInterval(timer);
            else draw();
        }, 50);
        return stream;
    };
})();
