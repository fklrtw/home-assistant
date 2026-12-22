import type {Logger} from 'pino';
import type {EntityArea} from '../classes/entity.js';
import type {Registry} from '../classes/registry.js';

/**
 * Ambient context supplied while constructing reactive signal entities via
 * {@link runInEntityContext}.
 *
 * Mirrors Angular's synchronous injection context so factories (`haEntity`,
 * `configSignal`, `computed`, `effect`, `trigger`) do not require passing
 * `registry`, `logger`, and `area` at every call site.
 */
export interface EntityContext {
  /**
   * Registry responsible for entity storage, dependency recording, and propagation.
   */
  registry: Registry;

  /**
   * Logger instance passed to constructed engine entities.
   */
  logger: Logger;

  /**
   * Optional owning area (`undefined` for home-level/global entities).
   */
  area?: EntityArea;
}

/**
 * Synchronous stack of active {@link EntityContext} frames.
 */
const entityContextStack: EntityContext[] = [];

/**
 * Push `context` onto the ambient entity context stack, execute `callback`
 * synchronously, and always pop the frame on exit (even if `callback` throws).
 *
 * Nested calls are supported. Asynchronous (`async` / Promise-returning)
 * callbacks are rejected explicitly because the synchronous context would be
 * popped before the first `await` resumes.
 *
 * @param context - Registry, logger, and optional area for entities created inside `callback`.
 * @param callback - Synchronous factory block creating signal entities.
 * @returns The synchronous return value of `callback`.
 * @throws Error if `callback` returns a Promise-like value.
 */
export function runInEntityContext<RESULT>(context: EntityContext, callback: () => RESULT): RESULT {
  entityContextStack.push(context);

  try {
    const result = callback();

    if (
      typeof result === 'object' &&
      result !== null &&
      'then' in result &&
      typeof (result as {then: unknown}).then === 'function'
    ) {
      throw new Error(
        'runInEntityContext() does not support async or Promise-returning callbacks because the ambient context is popped synchronously.',
      );
    }

    return result;
  } finally {
    entityContextStack.pop();
  }
}

/**
 * Retrieve the currently active {@link EntityContext}.
 *
 * @returns The top frame on the ambient entity context stack.
 * @throws Error if called outside {@link runInEntityContext}.
 */
export function currentEntityContext(): EntityContext {
  const activeContext = entityContextStack[entityContextStack.length - 1];

  if (typeof activeContext === 'undefined') {
    throw new Error(
      'Signal entity factories must be called inside runInEntityContext({registry, logger, area?}, () => { ... }).',
    );
  }

  return activeContext;
}
