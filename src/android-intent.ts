import type { QaStartOptions } from './session/adapter.ts'
import { isSensitiveKey, redactText } from './redaction/index.ts'

/** Validated Android launch configuration; no shell interpolation is ever used. */
export interface AndroidIntentConfig {
  component: string
  action?: string
  extras?: Readonly<Record<string, string>>
}

const COMPONENT = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*\/(?:\.?[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)$/
const ACTION = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/
const EXTRA_KEY = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/

/**
 * Android intent fields are operational Replay selectors. Extra keys use a
 * strict dotted-identifier grammar; each segment must independently survive
 * credential redaction. This preserves ordinary package-style keys such as
 * com.example.extra.FIXTURE without creating a generic high-entropy bypass.
 * Values remain fail-closed: any redaction change refuses the intent.
 */
export function projectAndroidIntentForReplay(value: unknown): AndroidIntentConfig {
  const intent = validateAndroidIntentConfig(value);
  const fields = [intent.component, ...(intent.action === undefined ? [] : [intent.action]), ...Object.values(intent.extras ?? {})];
  for (const field of fields) {
    if (redactText(field) !== field) throw new TypeError('Android intent field is not safe to record');
  }
  for (const key of Object.keys(intent.extras ?? {})) {
    const segments = key.split('.');
    if (segments.length < 2 || segments.some((segment) => isSensitiveKey(segment) || redactText(segment) !== segment)) {
      throw new TypeError('Android intent extra key is not safe to record');
    }
  }
  return intent;
}

export function validateAndroidIntentConfig(value: unknown, position = 'android intent'): AndroidIntentConfig {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError(position + ' must be an object')
  const obj = value as Record<string, unknown>
  for (const key of Object.keys(obj)) {
    if (key !== 'component' && key !== 'action' && key !== 'extras') throw new TypeError(position + ' has an unexpected field')
  }
  if (typeof obj.component !== 'string' || !COMPONENT.test(obj.component)) {
    throw new TypeError(position + '.component must be an explicit package/activity component')
  }
  let action: string | undefined
  if (obj.action !== undefined) {
    if (typeof obj.action !== 'string' || !ACTION.test(obj.action)) throw new TypeError(position + '.action must be an Android action identifier')
    action = obj.action
  }
  let extras: Record<string, string> | undefined
  if (obj.extras !== undefined) {
    if (typeof obj.extras !== 'object' || obj.extras === null || Array.isArray(obj.extras)) throw new TypeError(position + '.extras must be a string map')
    extras = {}
    for (const key of Object.keys(obj.extras).sort()) {
      const extra = (obj.extras as Record<string, unknown>)[key]
      if (!EXTRA_KEY.test(key)) throw new TypeError(position + '.extras contains an invalid key')
      if (typeof extra !== 'string') throw new TypeError(position + '.extras values must be strings')
      if (/[\u0000-\u001f\u007f]/.test(extra) || extra.length > 4096) throw new TypeError(position + '.extras contains an unsafe value')
      extras[key] = extra
    }
  }
  return { component: obj.component, ...(action === undefined ? {} : { action }), ...(extras === undefined ? {} : { extras }) }
}

export function androidIntentFromStart(options: QaStartOptions): AndroidIntentConfig | null {
  if (options.component === undefined && options.extras === undefined && options.action === undefined) return null
  return validateAndroidIntentConfig({
    component: options.component,
    ...(options.action === undefined ? {} : { action: options.action }),
    ...(options.extras === undefined ? {} : { extras: options.extras }),
  })
}

export function androidIntentArgs(config: AndroidIntentConfig): string[] {
  const validated = validateAndroidIntentConfig(config)
  const args = ['am', 'start', '-W', '-n', validated.component]
  if (validated.action !== undefined) args.push('-a', validated.action)
  for (const [key, value] of Object.entries(validated.extras ?? {}).sort(([a], [b]) => a.localeCompare(b))) args.push('--es', key, value)
  return args
}
