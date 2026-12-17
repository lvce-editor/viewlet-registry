import type {
  AsyncCommand,
  AsyncCommandContext,
  DirectEventCommandMap,
  DiffModule,
  Fn,
  Getter,
  IViewletRegistry,
  LoadContentFunction,
  RequestRender,
  StateUpdater,
  WrappedFn,
  WrappedGetter,
  WrappedLoadContent,
} from '../IViewletRegistry/IViewletRegistry.ts'
import type { StateTuple } from '../StateTuple/StateTuple.ts'

const toCommandId = (key: string): string => {
  const dotIndex = key.indexOf('.')
  return key.slice(dotIndex + 1)
}

export const create = <T>(): IViewletRegistry<T> => {
  const commandQueues = new Map<number, Promise<void>>()
  const instanceIds: Record<number | string, number> = Object.create(null)
  const generations: Record<number | string, number> = Object.create(null)
  const states: Record<number | string, StateTuple<T>> = Object.create(null)
  const commandMapRef: Record<string, WrappedFn> = Object.create(null)
  const commandsById: Record<string, WrappedFn | undefined> = Object.create(null)

  const getGeneration = (uid: number): number => generations[uid] || 0

  const hasState = (uid: number): boolean => uid in states

  const isCurrentGeneration = (uid: number, generation: number): boolean => {
    return hasState(uid) && getGeneration(uid) === generation
  }

  const updateState = (uid: number, generation: number, fallbackState: T, updater: StateUpdater<T>): Promise<T> => {
    if (!isCurrentGeneration(uid, generation)) {
      return Promise.resolve(fallbackState)
    }
    const current = states[uid]
    const updatedState = updater(current.newState)
    if (updatedState !== current.newState) {
      states[uid] = {
        newState: updatedState,
        oldState: current.oldState,
        scheduledState: updatedState,
      }
    }
    return Promise.resolve(updatedState)
  }

  const createAsyncCommandContext = (uid: number, generation: number): AsyncCommandContext<T> => {
    let latestState = states[uid].newState
    return {
      getState: (): T => {
        if (isCurrentGeneration(uid, generation)) {
          latestState = states[uid].newState
        }
        return latestState
      },
      updateState: async (updater): Promise<T> => {
        latestState = await updateState(uid, generation, latestState, updater)
        return latestState
      },
    }
  }

  const enqueueCommand = async (uid: number, command: () => Promise<void>): Promise<void> => {
    const previous = commandQueues.get(uid) || Promise.resolve()
    const run = async (): Promise<void> => {
      try {
        await previous
      } catch {
        // The previous caller receives its error; later commands must still run.
      }
      await command()
    }
    const current = run()
    commandQueues.set(uid, current)
    try {
      await current
    } finally {
      if (commandQueues.get(uid) === current) {
        commandQueues.delete(uid)
      }
    }
  }

  return {
    clear(): void {
      commandQueues.clear()
      for (const key of Object.keys(states)) {
        delete states[key]
      }
    },
    createDirectEventCommandMap(requestRender: RequestRender): DirectEventCommandMap {
      return {
        async 'Viewlet.executeViewletCommand'(uid: number, command: string, ...args: readonly unknown[]): Promise<void> {
          const fn = commandsById[command]
          if (!fn) {
            throw new Error(`Viewlet command not found: ${command}`)
          }
          await fn(uid, ...args)
          await requestRender(uid)
        },
      }
    },
    diff(uid: number, modules: readonly DiffModule<T>[], numbers: readonly number[]): readonly number[] {
      const { oldState, scheduledState } = states[uid]
      const diffResult: number[] = []
      for (let i = 0; i < modules.length; i++) {
        const fn = modules[i]
        if (!fn(oldState, scheduledState)) {
          diffResult.push(numbers[i])
        }
      }
      return diffResult
    },
    dispose(uid: number): void {
      commandQueues.delete(uid)
      delete states[uid]
    },
    get(uid: number): StateTuple<T> {
      return states[uid]
    },
    getCommandIds(): readonly string[] {
      const keys = Object.keys(commandMapRef)
      const ids = keys.map(toCommandId)
      return ids
    },
    getKeys(): readonly number[] {
      return Object.keys(states).map(Number)
    },
    registerCommands(commandMap): void {
      Object.assign(commandMapRef, commandMap)
      for (const [key, fn] of Object.entries(commandMap) as readonly [string, WrappedFn][]) {
        commandsById[toCommandId(key)] = fn
      }
    },
    set(uid, oldState: T, newState: T, scheduledState = newState): void {
      const isNew = !hasState(uid)
      if (isNew) {
        instanceIds[uid] = (instanceIds[uid] || 0) + 1
      }
      if (isNew || (oldState === newState && newState !== states[uid].newState)) {
        generations[uid] = getGeneration(uid) + 1
      }
      states[uid] = { newState, oldState, scheduledState: scheduledState ?? newState }
    },
    wrapAsyncCommand<Args extends readonly unknown[]>(fn: AsyncCommand<T, Args>): WrappedFn<Args> {
      const wrapped = async (uid: number, ...args: Args): Promise<void> => {
        const generation = getGeneration(uid)
        const context = createAsyncCommandContext(uid, generation)
        await fn(context, ...args)
      }
      return wrapped
    },
    wrapCommand<Args extends readonly unknown[]>(fn: Fn<T, Args>): WrappedFn<Args> {
      const wrapped = async (uid: number, ...args: Args): Promise<void> => {
        const generation = getGeneration(uid)
        const { newState, oldState } = states[uid]
        const newerState = await fn(newState, ...args)
        if (oldState === newerState || newState === newerState || !isCurrentGeneration(uid, generation)) {
          return
        }
        const latestOld = states[uid]
        const latestNew = { ...latestOld.newState, ...newerState }
        states[uid] = {
          newState: latestNew,
          oldState: latestOld.oldState,
          scheduledState: latestNew,
        }
      }
      return wrapped
    },
    wrapGetter<Args extends readonly unknown[], Result>(fn: Getter<T, Args, Result>): WrappedGetter<Args, Result> {
      const wrapped = (uid: number, ...args: Args): Result => {
        const { newState } = states[uid]
        return fn(newState, ...args)
      }
      return wrapped
    },
    wrapLoadContent<Args extends readonly unknown[]>(fn: LoadContentFunction<T, Args>): WrappedLoadContent<Args> {
      const wrapped = async (uid: number, ...args: Args): Promise<{ readonly error: undefined }> => {
        const generation = getGeneration(uid)
        const { newState, oldState } = states[uid]
        const { error, state } = await fn(newState, ...args)
        if (oldState === state || newState === state || !isCurrentGeneration(uid, generation)) {
          return {
            error,
          }
        }
        const latestOld = states[uid]
        const latestNew = { ...latestOld.newState, ...state }
        states[uid] = {
          newState: latestNew,
          oldState: latestOld.oldState,
          scheduledState: latestNew,
        }
        return {
          error,
        }
      }
      return wrapped
    },
    wrapSerialAsyncCommand<Args extends readonly unknown[]>(fn: AsyncCommand<T, Args>): WrappedFn<Args> {
      const wrapped = async (uid: number, ...args: Args): Promise<void> => {
        const instanceId = instanceIds[uid]
        await enqueueCommand(uid, async () => {
          if (!hasState(uid) || instanceIds[uid] !== instanceId) {
            return
          }
          const generation = getGeneration(uid)
          const context = createAsyncCommandContext(uid, generation)
          await fn(context, ...args)
        })
      }
      return wrapped
    },
    wrapSerialCommand<Args extends readonly unknown[]>(fn: Fn<T, Args>): WrappedFn<Args> {
      const wrapped = async (uid: number, ...args: Args): Promise<void> => {
        const instanceId = instanceIds[uid]
        await enqueueCommand(uid, async () => {
          if (!hasState(uid) || instanceIds[uid] !== instanceId) {
            return
          }
          const generation = getGeneration(uid)
          const { newState, oldState } = states[uid]
          const newerState = await fn(newState, ...args)
          if (oldState === newerState || newState === newerState || !isCurrentGeneration(uid, generation)) {
            return
          }
          const latestOld = states[uid]
          const latestNew = { ...latestOld.newState, ...newerState }
          states[uid] = {
            newState: latestNew,
            oldState: latestOld.oldState,
            scheduledState: latestNew,
          }
        })
      }
      return wrapped
    },
  }
}

export const terminate = (): void => {
  globalThis.close()
}
