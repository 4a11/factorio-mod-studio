// The verdict always belongs to one pack job. An earlier pass cannot override a missing or replaced ZIP.
export function archiveStatus(record, running = false) {
  if (!record?.exists) return { key: 'zip.unavailable', disabled: true };
  if (record.integrity !== 'ok') return { key: record.integrity === 'missing' ? 'zip.missing' : 'zip.invalid', disabled: true };
  if (record.blocked) return { key: 'zip.blocked', disabled: true };
  const state = running ? 'running' : record.state;
  return {
    key: state === 'succeeded' ? 'zip.passed' : state ? 'build.state.' + state : 'zip.untested',
    warning: record.changed === true ? 'zip.changed' : record.changed === false ? null : 'zip.unknown',
    disabled: running,
  };
}

// Each disabled action carries its reason. A previously verified ZIP can be published even when the game is offline.
export function archiveLocks(status, { checking, busy, gameReason, recovery, publishable }) {
  const both = checking ? 'content.loading' : busy ? 'build.busy' : status.disabled ? status.key : null;
  return {
    test: both || gameReason,
    publish: both || (recovery ? 'recovery.title' : publishable ? null : 'zip.publishAfterTest'),
  };
}

// Only explicit additions go into the request. Inherited and resolved mods stay controlled by the profile.
export function launchModState(inherited, automatic, chosen) {
  const locked = inherited || automatic;
  return { locked, checked: locked || chosen, marker: inherited ? 'launch.profile' : automatic ? 'ui.theme.auto' : '' };
}

// UI verdicts do not change the job state returned by the API.
export function displayState(job) {
  if (job.state !== 'succeeded') return job.state;
  const result = job.result;
  if (job.kind === 'pack' && result?.issues?.some(issue => issue.severity === 'error')) return 'withErrors';
  if (['run', 'try', 'smoke'].includes(job.kind) && result?.errorCount > 0) return 'withErrors';
  return job.state;
}

// The download URL identifies a filename, not a snapshot. History is newest first.
export function replacedArchive(job, history) {
  const name = job.result?.archive;
  if (!name) return false;
  const index = history.findIndex(other => other.id === job.id);
  return index > 0 && history.slice(0, index).some(other =>
    other.kind === 'pack' && other.state === 'succeeded' && other.result?.archive === name);
}

export function smokeInputs(ticks, seed) {
  const count = Number(ticks);
  const number = Number(seed);
  if (!/^\d+$/.test(ticks) || !Number.isSafeInteger(count) || count < 1 || count > 216000)
    return { error: 'build.error.ticks' };
  if (!/^-?\d+$/.test(seed) || !Number.isSafeInteger(number) || number < -2147483648 || number > 2147483647)
    return { error: 'build.error.seed' };
  return { body: { kind: 'smoke', ticks: count, seed: number } };
}

export function gameActions(env, installations, version) {
  const found = env?.found === true;
  const headless = found && installations.some(i => i.id === env.resolution?.chosenId && i.headless);
  const old = Number(/^(\d+)\./.exec(version ?? env?.resolution?.modVersion ?? '')?.[1] ?? 0) < 2;
  return { smoke: found, run: found && !headless, try: found && !headless && !old, headless, old };
}
