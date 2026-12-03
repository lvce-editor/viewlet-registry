import type { StateTuple } from '../StateTuple/StateTuple.ts'

export interface WrappedFn<Args extends readonly unknown[] = readonly unknown[]> {
  (uid: number, ...args: Args): Promise<void>
}

export interface WrappedGetter<Args extends readonly unknown[], Result> {
  (uid: number, ...args: Args): Result
}

export interface WrappedLoadContent<Args extends readonly unknown[]> {
  (uid: number, ...args: Args): Promise<{ readonly error: undefined }>
}

export interface StateUpdater<T> {
  (state: T): T
}

export interface AsyncCommandContext<T> {
  readonly getState: () => T
  readonly updateState: (updater: StateUpdater<T>) => Promise<T>
}

export interface AsyncCommand<T, Args extends readonly unknown[] = readonly never[]> {
  (context: AsyncCommandContext<T>, ...args: Args): Promise<void>
}

interface LoadContentResult<T> {
  readonly error: undefined
  readonly state: T
}

export interface LoadContentFunction<T, Args extends readonly unknown[]> {
  (state: T, ...args: Args): Promise<LoadContentResult<T>>
}

export interface Getter<T, Args extends readonly unknown[], Result> {
  (state: T, ...args: Args): Result
}

export interface Fn<T, Args extends readonly unknown[]> {
  (state: T, ...args: Args): T | Promise<T>
}

export interface DiffModule<T> {
  (oldState: T, newState: T): boolean
}

export interface RequestRender {
  (uid: number): Promise<void>
}

export interface DirectEventCommandMap {
  readonly 'Viewlet.executeViewletCommand': (uid: number, command: string, ...args: readonly unknown[]) => Promise<void>
}

export interface IViewletRegistry<T> {
  readonly clear: () => void
  readonly createDirectEventCommandMap: (requestRender: RequestRender) => DirectEventCommandMap
  readonly diff: (uid: number, modules: readonly DiffModule<T>[], numbers: readonly number[]) => readonly number[]
  readonly dispose: (uid: number) => void
  readonly get: (uid: number) => StateTuple<T>
  readonly getCommandIds: () => readonly string[]
  readonly getKeys: () => readonly number[]
  readonly registerCommands: (commandMap: Readonly<Record<string, unknown>>) => void
  readonly set: (uid: number, oldState: T, newState: T, scheduledState?: T) => void
  readonly wrapAsyncCommand: <Args extends readonly unknown[]>(fn: AsyncCommand<T, Args>) => WrappedFn<Args>
  readonly wrapCommand: <Args extends readonly unknown[]>(fn: Fn<T, Args>) => WrappedFn<Args>
  readonly wrapGetter: <Args extends readonly unknown[], Result>(fn: Getter<T, Args, Result>) => WrappedGetter<Args, Result>
  readonly wrapLoadContent: <Args extends readonly unknown[]>(fn: LoadContentFunction<T, Args>) => WrappedLoadContent<Args>
  readonly wrapSerialAsyncCommand: <Args extends readonly unknown[]>(fn: AsyncCommand<T, Args>) => WrappedFn<Args>
  readonly wrapSerialCommand: <Args extends readonly unknown[]>(fn: Fn<T, Args>) => WrappedFn<Args>
}
