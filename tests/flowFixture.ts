export const flowPlan = (index = 0) => ({
  bpm: 128, key: 'C', scale: 'major', mood: 'test', title: `星轨 ${index + 1}`,
  bars: ['C', 'Dm', 'Em', 'F', 'Am', 'Dm', 'G', 'C'].map((chord, i) => ({
    chord: i === 0 ? ['C', 'D', 'E', 'F', 'G', 'A', 'B'][index % 7] : chord,
    density: .5, rhythm: 'steady', holdRatio: .5, drums: 'full',
  })),
  motifs: [{ name: 'test', notes: [{ beat: 0, degree: index % 15, length: 1 }, { beat: 2, degree: 2, length: 1 }] }],
})

export const flowReply = (plan: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }] }))
