/** Run an onboarding action only while its account reference and operation set own the UI. */
export async function runFencedOnboardingAction({
  accountRef,
  accountOperations,
  revision,
  recoveryEpoch,
  action,
  step,
  edit,
  getAccountRef,
  getAccountOperations
}) {
  const isCurrent = () => getAccountRef() === accountRef && getAccountOperations() === accountOperations
  if (!isCurrent()) return { stale: true }
  const snapshot = await accountOperations.onboardingAction(action, step, revision, recoveryEpoch, edit)
  return isCurrent() ? { stale: false, snapshot } : { stale: true }
}
