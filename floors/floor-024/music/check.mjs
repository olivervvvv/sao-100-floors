import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const musicDir = dirname(fileURLToPath(import.meta.url));
const failures = [];
const waveforms = new Set(["sine", "triangle", "sawtooth", "square", "noise"]);

function fail(file, message) {
  failures.push(`${file}: ${message}`);
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function checkTrack(file, track) {
  if (track.schemaVersion !== 1) fail(file, "schemaVersion 必須為 1");
  for (const field of ["id", "title", "scene", "description"]) {
    if (typeof track[field] !== "string" || track[field].length === 0) {
      fail(file, `${field} 必須為非空字串`);
    }
  }
  if (track.original !== true) fail(file, "original 必須為 true");
  if (!finiteNumber(track.bpm) || track.bpm < 30 || track.bpm > 240) {
    fail(file, "bpm 必須在 30–240");
  }
  if (!Array.isArray(track.timeSignature) ||
      track.timeSignature.length !== 2 ||
      !Number.isInteger(track.timeSignature[0]) ||
      !Number.isInteger(track.timeSignature[1]) ||
      track.timeSignature[0] < 1 ||
      ![2, 4, 8, 16].includes(track.timeSignature[1])) {
    fail(file, "timeSignature 必須是有效拍號");
    return;
  }
  const nonLoopingSting = track.loop?.enabled === false;
  // 有錄製檔（recording）的曲目不佔即時合成的效能，長度上限放寬到 64 小節。
  const longest = track.recording ? 64 : 32;
  if (!Number.isInteger(track.bars) ||
      (nonLoopingSting ? track.bars < 4 || track.bars > 8 : track.bars < 16 || track.bars > longest)) {
    fail(file, nonLoopingSting ? "非循環短句的 bars 必須為 4–8 的整數" : `循環曲的 bars 必須為 16–${longest} 的整數`);
  }
  if (!track.key || typeof track.key.tonic !== "string" || typeof track.key.scale !== "string") {
    fail(file, "key 必須含 tonic 與 scale");
  }
  if (track.mix !== undefined) {
    if (track.mix.lowpassHz !== undefined && (!finiteNumber(track.mix.lowpassHz) || track.mix.lowpassHz < 200 || track.mix.lowpassHz > 12000)) {
      fail(file, "mix.lowpassHz 必須在 200–12000");
    }
    if (track.mix.targetLoudnessDb !== undefined && (!finiteNumber(track.mix.targetLoudnessDb) || track.mix.targetLoudnessDb < -40 || track.mix.targetLoudnessDb > -6)) {
      fail(file, "mix.targetLoudnessDb 必須在 -40 至 -6 dBFS");
    }
    if (track.mix.echo !== undefined && (!finiteNumber(track.mix.echo.delayMs) || track.mix.echo.delayMs < 20 || track.mix.echo.delayMs > 500 ||
        !finiteNumber(track.mix.echo.feedback) || track.mix.echo.feedback < 0 || track.mix.echo.feedback > .55 ||
        !finiteNumber(track.mix.echo.mix) || track.mix.echo.mix < 0 || track.mix.echo.mix > .35)) {
      fail(file, "mix.echo 參數無效");
    }
  }

  const beatsPerBar = track.timeSignature[0] * 4 / track.timeSignature[1];
  const totalBeats = track.bars * beatsPerBar;
  if (track.recording !== undefined) {
    const { file: audio, gain, settle } = track.recording;
    if (audio !== `${track.id}.mp3`) fail(file, "recording.file 必須為 <id>.mp3");
    if (!finiteNumber(gain) || gain <= 0 || gain > 2) fail(file, "recording.gain 必須在 0–2");
    if (!Number.isInteger(settle) || settle < 1 || settle > 4) fail(file, "recording.settle 必須為 1–4 小節");
  }
  const loop = track.loop;
  if (nonLoopingSting) {
    if (!loop || loop.enabled !== false || Object.hasOwn(loop, "startBeat") || Object.hasOwn(loop, "endBeat")) {
      fail(file, "非循環短句只可設定 loop.enabled=false");
    }
  } else if (!loop || loop.enabled === false || !finiteNumber(loop.startBeat) || !finiteNumber(loop.endBeat) ||
      loop.startBeat < 0 || loop.endBeat <= loop.startBeat ||
      loop.endBeat > totalBeats ||
      Math.abs((loop.endBeat - loop.startBeat) / beatsPerBar -
        Math.round((loop.endBeat - loop.startBeat) / beatsPerBar)) > 1e-9) {
    fail(file, "loop 必須位於曲目內，並落在完整小節邊界");
  }

  if (!track.instruments || typeof track.instruments !== "object") {
    fail(file, "instruments 必須是物件");
    return;
  }
  for (const [name, instrument] of Object.entries(track.instruments)) {
    if (!waveforms.has(instrument.waveform)) fail(file, `樂器 ${name} waveform 無效`);
    if (!Array.isArray(instrument.range) || instrument.range.length !== 2 ||
        instrument.range.some(value => !Number.isInteger(value) || value < 0 || value > 127) ||
        instrument.range[0] > instrument.range[1]) {
      fail(file, `樂器 ${name} range 必須是有效 MIDI 區間`);
    }
    if (!finiteNumber(instrument.gain) || instrument.gain < 0 || instrument.gain > 1) {
      fail(file, `樂器 ${name} gain 必須在 0–1`);
    }
    const env = instrument.envelope;
    if (!env || ["attack", "decay", "sustain", "release"].some(key => !finiteNumber(env[key])) ||
        ["attack", "decay", "release"].some(key => env[key] < 0) ||
        env.sustain < 0 || env.sustain > 1) {
      fail(file, `樂器 ${name} envelope 無效`);
    }
    if (!finiteNumber(instrument.filterHz) || instrument.filterHz <= 0) {
      fail(file, `樂器 ${name} filterHz 必須大於 0`);
    }
  }

  if (!track.patterns || typeof track.patterns !== "object" ||
      Object.keys(track.patterns).length === 0) {
    fail(file, "patterns 必須含至少一個單小節模式");
    return;
  }
  for (const [patternName, notes] of Object.entries(track.patterns)) {
    if (!Array.isArray(notes)) {
      fail(file, `pattern ${patternName} 必須是音符陣列`);
      continue;
    }
    for (const [index, note] of notes.entries()) {
      if (!Array.isArray(note) || note.length !== 4 || note.some(value => !finiteNumber(value))) {
        fail(file, `pattern ${patternName} 音符 ${index} 格式必須為 [beat,pitch,duration,velocity]`);
        continue;
      }
      const [beat, pitch, duration, velocity] = note;
      if (beat < 0 || duration <= 0 || beat + duration > beatsPerBar + 1e-9) {
        fail(file, `pattern ${patternName} 音符 ${index} 超出 ${beatsPerBar} 拍小節`);
      }
      if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) {
        fail(file, `pattern ${patternName} 音符 ${index} MIDI 音高無效`);
      }
      if (velocity < 0 || velocity > 1) {
        fail(file, `pattern ${patternName} 音符 ${index} velocity 必須在 0–1`);
      }
    }
  }

  if (!Array.isArray(track.voices) || track.voices.length === 0) {
    fail(file, "voices 必須含至少一個聲部");
    return;
  }
  for (const [voiceIndex, voice] of track.voices.entries()) {
    const instrument = track.instruments[voice.instrument];
    if (!instrument) {
      fail(file, `voice ${voiceIndex} 引用不存在的樂器 ${voice.instrument}`);
      continue;
    }
    if (!Array.isArray(voice.sequence) || voice.sequence.length !== track.bars) {
      fail(file, `voice ${voiceIndex} sequence 長度必須等於 ${track.bars}`);
      continue;
    }
    for (const patternName of voice.sequence) {
      const notes = track.patterns[patternName];
      if (!notes) {
        fail(file, `voice ${voiceIndex} 引用不存在的 pattern ${patternName}`);
        continue;
      }
      for (const [index, note] of notes.entries()) {
        const pitch = note[1];
        if (pitch < instrument.range[0] || pitch > instrument.range[1]) {
          fail(file, `voice ${voiceIndex} pattern ${patternName} 音符 ${index} 超出 ${voice.instrument} 音域`);
        }
      }
    }
  }
}

const names = (await readdir(musicDir))
  .filter(name => name.endsWith(".json"))
  .sort();

if (names.length === 0) failures.push("找不到任何 JSON 曲目");

for (const name of names) {
  try {
    const track = JSON.parse(await readFile(join(musicDir, name), "utf8"));
    checkTrack(name, track);
  } catch (error) {
    fail(name, `JSON 讀取或解析失敗：${error.message}`);
  }
}

if (failures.length > 0) {
  console.error(`音樂校驗失敗（${failures.length} 項）：`);
  for (const failure of failures) console.error(`- ${failure}`);
  process.exitCode = 1;
} else {
  console.log(`音樂校驗通過：${names.length} 首；循環曲為 16–32 小節（有錄製檔者至多 64），非循環短句為 4–8 小節，序列、循環點與音域合法。`);
}
