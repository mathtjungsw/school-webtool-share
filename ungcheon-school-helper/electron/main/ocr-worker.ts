import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

export function openKoreanOcr(engineDirectory: string) {
  const local = createRequire(join(engineDirectory, 'engine.cjs'))
  const { createWorker, OEM } = local('tesseract.js') as typeof import('tesseract.js')
  const language = local('@tesseract.js-data/kor') as { langPath: string; gzip: boolean }
  return createWorker('kor', OEM.LSTM_ONLY, {
    langPath: language.langPath,
    gzip: language.gzip,
    cacheMethod: 'none',
    workerPath: local.resolve('tesseract.js/src/worker-script/node/index.js'),
    corePath: dirname(local.resolve('tesseract.js-core/package.json')),
  })
}
