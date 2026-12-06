// Only the local booth URL issued by the radio relay enables broadcast.
export function createRadio(context, mix, announce) {
  const setting = new URLSearchParams(location.search).get("radio") ?? "";
  const match = /^(\d{4,5})\.([A-Za-z0-9_-]{20,40})$/.exec(setting);
  if (!match || location.hostname !== "127.0.0.1" || Number(match[1]) > 65535) return null;

  const [, port, key] = match;
  const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"]
    .find((type) => window.MediaRecorder?.isTypeSupported(type));
  if (!mimeType) {
    announce("This browser cannot broadcast the booth. Try Chrome.");
    return null;
  }

  const input = context.createMediaStreamDestination();
  mix.connect(input);
  let recorder;
  return {
    start() {
      if (recorder?.state === "recording") return;
      const upload = `http://127.0.0.1:${port}/booth/${crypto.randomUUID().replaceAll("-", "")}`;
      const capture = new MediaRecorder(input.stream, { mimeType, audioBitsPerSecond: 128000 });
      const contentType = mimeType.split(";")[0];
      let queue = Promise.resolve();
      let failed = false;
      const fail = () => {
        if (failed) return;
        failed = true;
        if (capture.state === "recording") capture.stop();
        announce("The radio relay disconnected.");
      };
      capture.ondataavailable = ({ data }) => {
        if (!data.size) return;
        queue = queue.then(async () => {
          if (failed) return;
          const response = await fetch(upload, {
            method: "POST",
            headers: { "Content-Type": contentType, "X-Radio-Key": key },
            body: data,
            signal: AbortSignal.timeout(4000),
          });
          if (!response.ok) throw new Error("Radio upload failed");
        }).catch(fail);
      };
      capture.onerror = fail;
      capture.start(500);
      recorder = capture;
    },
  };
}
