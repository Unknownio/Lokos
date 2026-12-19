import type { RegistryModelDTO } from '@shared/types'

type ResearchModelCandidate = Pick<
  RegistryModelDTO,
  'configId' | 'modelId' | 'displayName' | 'type' | 'hidden' | 'providerEnabled' | 'locality'
>

export function selectAutomaticWebResearchModel(
  models: ResearchModelCandidate[]
): ResearchModelCandidate | null {
  const nemotrons = models.filter(
    (model) =>
      model.providerEnabled &&
      !model.hidden &&
      model.type === 'chat' &&
      /nemotron/i.test(`${model.modelId} ${model.displayName}`)
  )

  return nemotrons.find((model) => model.locality === 'local') ?? nemotrons[0] ?? null
}
