// Voice messages: recording and playing.

const MAX_VOICE = 180;        // seconds
const VOICE_FORMATS = ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

let recording = null;         // the voice message being recorded
let players = [];             // audio players in the chat

const canRecord = () => Boolean(window.MediaRecorder && navigator.mediaDevices);

function formatTime(seconds) {
  const whole = Math.floor(seconds || 0);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

async function startRecording() {
  if (!chatting || recording) return;
  if (!canRecord()) return toast("This browser cannot record here. Open the app over https.");
  if (call) return toast("End the call to record a voice message.");

  const mine = { recorder: null, stream: null, clock: null, started: 0, send: false };
  recording = mine;
  showRecordBar(true);
  $("recordTime").textContent = "Starting...";
  $("recordSend").disabled = true;

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: micSettings(preferredMic) }).catch(() => navigator.mediaDevices.getUserMedia({ audio: micSettings() }));
    // It may have been cancelled while the permission question was open.
    if (recording !== mine) return stream.getTracks().forEach((track) => track.stop());
    mine.stream = stream;

    const format = VOICE_FORMATS.find((type) => MediaRecorder.isTypeSupported(type));
    mine.recorder = new MediaRecorder(stream, format ? { mimeType: format, audioBitsPerSecond: 64000 } : {});
    const pieces = [];
    mine.recorder.ondataavailable = (event) => event.data.size && pieces.push(event.data);
    mine.recorder.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      if (!mine.send || !chatting) return;
      const type = (mine.recorder.mimeType || "audio/webm").split(";")[0];
      const ending = { "audio/mp4": "m4a", "audio/ogg": "ogg" }[type] || "webm";
      const file = new File(pieces, `voice-message.${ending}`, { type });
      queueFile(file, { voice: true, duration: mine.seconds });
    };
    mine.recorder.start();
    mine.started = Date.now();
    $("recordSend").disabled = false;
    const tick = () => {
      const seconds = (Date.now() - mine.started) / 1000;
      $("recordTime").textContent = `Recording ${formatTime(seconds)}`;
      if (seconds >= MAX_VOICE) stopRecording(true);
    };
    tick();
    mine.clock = setInterval(tick, 250);
  } catch {
    if (recording !== mine) return;
    stopRecording(false);
    toast("Allow access to your microphone to record.");
  }
}

function stopRecording(send) {
  const mine = recording;
  if (!mine) return;
  recording = null;
  clearInterval(mine.clock);
  mine.seconds = mine.started ? (Date.now() - mine.started) / 1000 : 0;
  mine.send = send && mine.seconds >= 1;
  if (send && !mine.send) toast("Too short. Record for at least one second.");
  if (mine.recorder && mine.recorder.state !== "inactive") mine.recorder.stop();
  else if (mine.stream) mine.stream.getTracks().forEach((track) => track.stop());
  showRecordBar(false);
}

function showRecordBar(on) {
  $("recordBar").hidden = !on;
  $("messageForm").hidden = on;
  if (on) toggleEmojis(false);
}

function makePlayer(url, duration, name) {
  const box = element("div", "player");
  const audioElement = new Audio(url);
  const play = roundButton("play", "Play voice message", "file-action play");
  const seek = element("input");
  seek.type = "range";
  seek.min = 0;
  seek.max = 1000;
  seek.value = 0;
  seek.setAttribute("aria-label", "Position in voice message");
  const clock = element("span", "player-time", formatTime(duration));
  const save = element("a", "player-save");
  save.href = url;
  save.download = name;
  save.title = "Download";
  save.setAttribute("aria-label", `Download ${name}`);
  save.append(makeIcon("download"));
  box.append(play, seek, clock, save);
  players.push(audioElement);

  // Recorded files may not know their own length, so use the sender's timing.
  const length = () => (Number.isFinite(audioElement.duration) ? audioElement.duration : duration) || 1;
  const setIcon = (icon, label) => {
    play.replaceChildren(makeIcon(icon));
    play.setAttribute("aria-label", label);
  };

  play.addEventListener("click", () => {
    if (!audioElement.paused) return audioElement.pause();
    players.forEach((other) => other.pause());
    audioElement.play().catch(() => toast("This voice message cannot play here. Download it instead."));
  });
  audioElement.addEventListener("play", () => setIcon("pause", "Pause voice message"));
  audioElement.addEventListener("pause", () => setIcon("play", "Play voice message"));
  audioElement.addEventListener("timeupdate", () => {
    seek.value = Math.min(1000, (audioElement.currentTime / length()) * 1000);
    clock.textContent = formatTime(audioElement.currentTime);
  });
  audioElement.addEventListener("ended", () => {
    audioElement.currentTime = 0;
    seek.value = 0;
    clock.textContent = formatTime(duration);
  });
  seek.addEventListener("input", () => (audioElement.currentTime = (seek.value / 1000) * length()));
  return box;
}

function clearPlayers() {
  players.forEach((item) => item.pause());
  players = [];
}

$("micButton").addEventListener("click", startRecording);
$("recordCancel").addEventListener("click", () => stopRecording(false));
$("recordSend").addEventListener("click", () => stopRecording(true));
updateComposer();
