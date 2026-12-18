import neon from '../assets/midi/neon-demo.mid?inline'
import crimson from '../assets/midi/crimson-orbit.mid?inline'
import voidBloom from '../assets/midi/void-bloom.mid?inline'
import { readSongMidi } from '../audio/midi'
import { levelCatalog as draftLevels } from './sampleChart'

const assets = [neon, crimson, voidBloom]

export const levelCatalog = draftLevels.map(({ id, title, subtitle }, index) => {
  const encoded = assets[index].includes(',') ? assets[index].split(',')[1] : assets[index]
  const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0))
  return { id, title, subtitle, ...readSongMidi(bytes, id) }
})

export function sessionEndMs(musicEndMs: number, chartEndMs: number, renderedMusicEndMs = musicEndMs) {
  return Math.max(renderedMusicEndMs + 180, chartEndMs + 1200)
}
