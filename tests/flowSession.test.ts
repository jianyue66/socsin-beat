import { expect, it, vi } from 'vitest'
import { FlowSession, maxArchiveBatches } from '../src/flow/session'

vi.mock('../src/flow/transport', () => ({
  FlowTransport: class {
    async unlock() {}
    start() {}
    stop() {}
    prune() {}
    dispose() {}
    async append(_music: unknown, earliest: number) { return earliest }
  },
}))
vi.mock('../src/flow/music', () => ({
  prepareFlowBatch: vi.fn(async () => ({ music: [], notes: [], durationMs: 1000, title: '测试', midi: Uint8Array.of(1) })),
}))

it('retains only the newest batches for export without renumbering them', async () => {
  const session = new FlowSession('easy', [0], { apiKey: 'key', baseUrl: 'https://example.com', model: 'model' }, vi.fn(), vi.fn())
  const onError = vi.fn()
  await session.start(0)
  for (let batch = 1; batch <= maxArchiveBatches; batch++) {
    session.update(batch * 1000, onError)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  expect(onError).not.toHaveBeenCalled()
  expect(session.getExportBatches().map(({ number }) => number)).toEqual(
    Array.from({ length: maxArchiveBatches }, (_, index) => index + 2),
  )
  session.dispose()
})

it('passes the real generation failure to onError without retrying it as LLM work', async () => {
  const error = new Error('音频排程失败')
  const prepare = vi.mocked((await import('../src/flow/music')).prepareFlowBatch)
  prepare.mockClear()
  prepare.mockResolvedValueOnce({ music: [], notes: [], durationMs: 1000, title: '测试', midi: Uint8Array.of(1) })
  const transport = (await import('../src/flow/transport')).FlowTransport
  vi.spyOn(transport.prototype, 'append').mockRejectedValueOnce(error)
  const session = new FlowSession('easy', [0], { apiKey: 'key', baseUrl: 'https://example.com', model: 'model' }, vi.fn(), vi.fn())
  const onError = vi.fn()
  await expect(session.start(0)).rejects.toBe(error)
  expect(prepare).toHaveBeenCalledOnce()
  session.dispose()
  expect(onError).not.toHaveBeenCalled()
})

it('passes an append failure to update without retrying the LLM batch', async () => {
  const error = new Error('心流音频排程失败：start failed')
  const prepare = vi.mocked((await import('../src/flow/music')).prepareFlowBatch)
  prepare.mockClear()
  const transport = (await import('../src/flow/transport')).FlowTransport
  const append = vi.spyOn(transport.prototype, 'append')
    .mockResolvedValueOnce(0)
    .mockRejectedValueOnce(error)
  const session = new FlowSession('easy', [0], { apiKey: 'key', baseUrl: 'https://example.com', model: 'model' }, vi.fn(), vi.fn())
  await session.start(0)
  const onError = vi.fn()
  session.update(1000, onError)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(onError).toHaveBeenCalledWith(error)
  expect(prepare).toHaveBeenCalledTimes(2)
  expect(append).toHaveBeenCalledTimes(2)
  session.dispose()
})
