import type { MusicNote } from './midi'

const sampleRate = 32_000

type Patch = {
  harmonics: number[]
  attack: number
  decay: number
  sustain: number
  release: number
  level: number
}

// Original timbres, indexed by the 16 General MIDI program families.
const patches: Patch[] = [
  { harmonics: [1, .46, .3, .13, .08], attack: .004, decay: .24, sustain: .26, release: .09, level: .22 }, // piano
  { harmonics: [1, .04, .4, .02, .24, .08], attack: .003, decay: .32, sustain: .14, release: .14, level: .19 }, // tuned percussion
  { harmonics: [1, .47, .28, .18, .1], attack: .012, decay: .08, sustain: .88, release: .035, level: .15 }, // organ
  { harmonics: [1, .5, .36, .19, .12, .09], attack: .003, decay: .17, sustain: .23, release: .065, level: .2 }, // guitar
  { harmonics: [1, .22, .09, .035], attack: .004, decay: .13, sustain: .63, release: .05, level: .28 }, // bass
  { harmonics: [1, .5, .32, .24, .19, .16, .13], attack: .055, decay: .12, sustain: .81, release: .13, level: .15 }, // strings
  { harmonics: [1, .22, .14, .04, .07], attack: .045, decay: .16, sustain: .76, release: .13, level: .16 }, // ensemble
  { harmonics: [1, .72, .52, .35, .24, .15], attack: .018, decay: .15, sustain: .78, release: .075, level: .18 }, // brass
  { harmonics: [1, .08, .55, .1, .24, .05, .13], attack: .016, decay: .1, sustain: .76, release: .065, level: .16 }, // reed
  { harmonics: [1, .17, .035, .015], attack: .028, decay: .13, sustain: .74, release: .065, level: .17 }, // pipe
  { harmonics: [1, .34, .45, .21, .26, .14, .17, .1], attack: .006, decay: .13, sustain: .8, release: .07, level: .18 }, // lead
  { harmonics: [1, .29, .11, .07], attack: .08, decay: .18, sustain: .74, release: .23, level: .13 }, // pad
  { harmonics: [1, .18, .27, .12, .09], attack: .037, decay: .2, sustain: .53, release: .19, level: .14 }, // effects
  { harmonics: [1, .63, .31, .24, .19, .13], attack: .003, decay: .22, sustain: .23, release: .09, level: .19 }, // ethnic
  { harmonics: [1, .28, .4, .12, .16], attack: .003, decay: .11, sustain: .12, release: .065, level: .19 }, // percussion
  { harmonics: [1, .16, .42, .09, .24, .1], attack: .014, decay: .15, sustain: .4, release: .12, level: .15 }, // sound effects
]

type Drum = { length: number; frequency: number; sweep: number; tone: number; noise: number; brightness: number; decay: number }

function drumPatch(pitch: number): Drum {
  if (pitch === 35 || pitch === 36) return { length: .29, frequency: 45, sweep: 112, tone: .85, noise: .07, brightness: .2, decay: 17 }
  if (pitch === 38 || pitch === 40 || pitch === 39) return { length: .22, frequency: pitch === 40 ? 205 : 169, sweep: 64, tone: .29, noise: .7, brightness: .46, decay: 24 }
  if (pitch === 42 || pitch === 44 || pitch === 46) return { length: pitch === 46 ? .4 : .105, frequency: 493, sweep: 0, tone: .02, noise: .58, brightness: .97, decay: pitch === 46 ? 14 : 62 }
  if (pitch >= 41 && pitch <= 50 && ![42, 44, 46, 49].includes(pitch)) return { length: .23, frequency: 68 * 2 ** ((pitch - 41) / 12), sweep: 53, tone: .69, noise: .15, brightness: .22, decay: 19 }
  if ([49, 51, 52, 53, 55, 57, 59].includes(pitch)) return { length: .57, frequency: 380, sweep: 23, tone: .04, noise: .52, brightness: .82, decay: 10 }
  return { length: .16, frequency: 300 * 2 ** ((pitch - 53) / 24), sweep: 20, tone: .46, noise: .35, brightness: .6, decay: 38 }
}

function makeDrum(pitch: number, patch: Drum): Float32Array {
  const samples = new Float32Array(Math.ceil(patch.length * sampleRate))
  let seed = (pitch + 1) * 0x2871
  let previous = 0
  let phase = 0
  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const noise = seed / 0x80000000 - 1
    const filtered = (noise - previous * patch.brightness) / (1 + patch.brightness)
    previous = noise
    phase += (patch.frequency + patch.sweep * Math.exp(-t * 48)) * (2 * Math.PI / sampleRate)
    const fade = Math.min(1, t / .001, (patch.length - t) / .012)
    samples[i] = fade * (patch.tone * Math.sin(phase) * Math.exp(-t * patch.decay * 1.35)
      + patch.noise * filtered * Math.exp(-t * patch.decay))
  }
  return samples
}

const waveSize = 2048

function makeWave(patch: Patch, program: number, frequency: number): Float32Array {
  // Give the eight variants in each family progressively brighter overtones.
  const brightness = .71 + (program % 8) * .085
  const harmonics = patch.harmonics.slice(0, Math.floor(sampleRate / (frequency * 2)))
    .map((amp, harmonic) => amp * brightness ** harmonic)
  const wave = new Float32Array(waveSize + 1)
  let peak = 0
  for (let i = 0; i < waveSize; i++) {
    let sample = 0
    const phase = i * 2 * Math.PI / waveSize
    for (let h = 0; h < harmonics.length; h++) sample += harmonics[h] * Math.sin(phase * (h + 1))
    wave[i] = sample
    peak = Math.max(peak, Math.abs(sample))
  }
  if (peak > 0) for (let i = 0; i < waveSize; i++) wave[i] /= peak
  return wave
}

function mixTone(samples: Float32Array, start: number, length: number, wave: Float32Array, patch: Patch, step: number, level: number) {
  const attack = Math.min(length >> 1, Math.round(patch.attack * sampleRate))
  const decay = Math.round(patch.decay * sampleRate)
  const decayEnd = Math.min(attack + decay, length)
  const decayFactor = patch.sustain ** (1 / decay)
  const release = Math.round(patch.release * sampleRate)
  const releaseFactor = .0001 ** (1 / release)
  const end = Math.min(length + release, samples.length - start)
  let phase = 0
  let gain = level * patch.level
  for (let i = 0; i < end; i++) {
    if (i >= length) gain *= releaseFactor
    else if (i > attack && i <= decayEnd) gain *= decayFactor
    const amp = i < attack ? gain * i / attack : gain
    const j = phase | 0
    const value = wave[j] + (wave[j + 1] - wave[j]) * (phase - j)
    samples[start + i] += value * amp
    phase += step
    if (phase >= waveSize) phase -= waveSize
  }
}

function renderLengthSamples(notes: MusicNote[], durationMs: number): number {
  let length = Math.max(0, durationMs) * sampleRate / 1000
  for (const note of notes) {
    if (note.velocity <= 0) continue
    const start = Math.max(0, Math.round(note.startMs * sampleRate / 1000))
    if (note.channel === 9) {
      length = Math.max(length, start + Math.ceil(drumPatch(note.pitch).length * sampleRate))
      continue
    }
    const patch = patches[Math.floor(note.program / 8)] ?? patches[0]
    const noteLength = Math.max(.009 * sampleRate, Math.round(note.endMs * sampleRate / 1000) - start)
    length = Math.max(length, start + noteLength + Math.round(patch.release * sampleRate))
  }
  return Math.ceil(length)
}

/** Return the offline buffer length, rounded up to a whole millisecond. */
export function renderDurationMs(notes: MusicNote[], durationMs = 0): number {
  return Math.ceil(renderLengthSamples(notes, durationMs) * 1000 / sampleRate)
}

export async function renderSong(notes: MusicNote[], durationMs: number): Promise<AudioBuffer> {
  const Constructor = globalThis.OfflineAudioContext ??
    (globalThis as typeof globalThis & { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext
  if (!Constructor) throw new Error('MIDI playback requires a browser with Web Audio (OfflineAudioContext).')

  const durationMsWithTails = renderDurationMs(notes, durationMs)
  const context = new Constructor(1, Math.max(1, Math.ceil(durationMsWithTails * sampleRate / 1000)), sampleRate)
  const waves = new Map<number, Float32Array>()
  const drums = new Map<number, Float32Array>()
  // Batch events into four melodic stems plus drums. Hundreds of one-shot
  // Web Audio nodes make offline graph processing far slower than wavetable
  // synthesis; the offline context only has to mix these five buffers.
  const stems = new Map<number, { buffer: AudioBuffer; samples: Float32Array }>()
  for (const note of notes) {
    if (note.velocity <= 0) continue
    const volume = (Math.min(127, note.velocity) / 127) ** 1.45
    const start = Math.max(0, Math.round(note.startMs * sampleRate / 1000))
    const family = Math.floor(note.program / 8)
    const stem = note.channel === 9 ? 4 : family >> 2
    let track = stems.get(stem)
    if (!track) {
      const buffer = context.createBuffer(1, context.length, sampleRate)
      track = { buffer, samples: buffer.getChannelData(0) }
      stems.set(stem, track)
    }
    const { samples } = track
    if (note.channel === 9) {
      let drum = drums.get(note.pitch)
      if (!drum) {
        drum = makeDrum(note.pitch, drumPatch(note.pitch))
        drums.set(note.pitch, drum)
      }
      const end = Math.min(drum.length, samples.length - start)
      const gain = volume * .48
      for (let i = 0; i < end; i++) samples[start + i] += drum[i] * gain
    } else {
      const patch = patches[family] ?? patches[0]
      const frequency = 440 * 2 ** ((note.pitch - 69) / 12)
      const key = note.program * 128 + note.pitch
      let wave = waves.get(key)
      if (!wave) {
        wave = makeWave(patch, note.program, frequency)
        waves.set(key, wave)
      }
      const length = Math.max(.009 * sampleRate, Math.round(note.endMs * sampleRate / 1000) - start)
      mixTone(samples, start, length, wave, patch, frequency * waveSize / sampleRate, volume)
    }
  }

  for (const { buffer } of stems.values()) {
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(context.destination)
    source.start()
  }

  // Preserve mix dynamics and tame dense sections without introducing a
  // compressor's lookahead delay (the waveform stays aligned to the MIDI).
  const buffer = await context.startRendering()
  const samples = buffer.getChannelData(0)
  let peak = 0
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]))
  if (peak > 0) {
    const gain = Math.min(1.8, .92 / peak)
    for (let i = 0; i < samples.length; i++) samples[i] *= gain
  }
  return buffer
}
