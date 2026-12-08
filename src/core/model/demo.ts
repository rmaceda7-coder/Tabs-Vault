import * as alphaTab from '@coderline/alphatab'

const BS = String.fromCharCode(92)

/** A small guitar + bass groove used to try out playback and practice features. */
export function demoSongTex(): string {
  const riff = [
    ':8 0.6 0.6 3.6 0.6 5.6 0.6 3.6 2.6',
    ':8 0.6 0.6 3.6 0.6 (5.5 5.4).4 (3.5 3.4).4',
    ':8 0.6 0.6 3.6 0.6 5.6 0.6 3.6 2.6',
    ':4 (0.6 2.5 2.4) (0.6 2.5 2.4) :8 (3.6 5.5 5.4) (3.6 5.5 5.4) :4 (5.6 7.5 7.4)',
  ]
  const bassLine = [
    ':8 0.4 0.4 3.4 0.4 5.4 0.4 3.4 2.4',
    ':8 0.4 0.4 3.4 0.4 :4 5.3 3.3',
    ':8 0.4 0.4 3.4 0.4 5.4 0.4 3.4 2.4',
    ':4 0.4 0.4 :8 3.4 3.4 :4 5.4',
  ]
  return [
    `${BS}title "Demo Groove"`,
    `${BS}artist "TabsVault"`,
    `${BS}tempo 100`,
    '.',
    `${BS}track "Guitar"`,
    `${BS}staff {tabs}`,
    `${BS}tuning E4 B3 G3 D3 A2 E2`,
    `${BS}instrument 29`,
    [...riff, ...riff].join(' | '),
    `${BS}track "Bass"`,
    `${BS}staff {tabs}`,
    `${BS}tuning G2 D2 A1 E1`,
    `${BS}instrument 33`,
    `${BS}clef F4`,
    [...bassLine, ...bassLine].join(' | '),
  ].join('\n')
}

export function createDemoSong(): alphaTab.model.Score {
  const importer = new alphaTab.importer.AlphaTexImporter()
  importer.initFromString(demoSongTex(), new alphaTab.Settings())
  return importer.readScore()
}
