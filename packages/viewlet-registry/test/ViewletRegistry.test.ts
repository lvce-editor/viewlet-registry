import { expect, jest, test } from '@jest/globals'
import * as ViewletRegistry from '../src/parts/ViewletRegistry/ViewletRegistry.ts'

interface TestState {
  readonly count: number
  readonly values: readonly string[]
}

const createState = (): TestState => ({
  count: 0,
  values: [],
})

test('create', () => {
  expect(ViewletRegistry.create).toBeDefined()
})

test('createDirectEventCommandMap executes the registered command and requests a render', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const command = jest.fn(async (_uid: number, _value: string) => {})
  const requestRender = jest.fn(async (_uid: number) => {})
  registry.registerCommands({
    'Test.handleInput': command,
  })
  const directCommandMap = registry.createDirectEventCommandMap(requestRender)

  await directCommandMap['Viewlet.executeViewletCommand'](42, 'handleInput', 'hello')

  expect(command).toHaveBeenCalledWith(42, 'hello')
  expect(requestRender).toHaveBeenCalledWith(42)
})

test('createDirectEventCommandMap does not request a render when the command fails', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const requestRender = jest.fn(async (_uid: number) => {})
  registry.registerCommands({
    'Test.handleInput': async () => {
      throw new Error('command failed')
    },
  })
  const directCommandMap = registry.createDirectEventCommandMap(requestRender)

  await expect(directCommandMap['Viewlet.executeViewletCommand'](42, 'handleInput')).rejects.toThrow('command failed')
  expect(requestRender).not.toHaveBeenCalled()
})

test('createDirectEventCommandMap rejects unknown commands', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const requestRender = jest.fn(async (_uid: number) => {})
  const directCommandMap = registry.createDirectEventCommandMap(requestRender)

  await expect(directCommandMap['Viewlet.executeViewletCommand'](42, 'missing')).rejects.toThrow('Viewlet command not found: missing')
  expect(requestRender).not.toHaveBeenCalled()
})

test('wrapAsyncCommand should update state', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const state = createState()
  registry.set(1, state, state)
  const command = registry.wrapAsyncCommand(async (context, count: number) => {
    await context.updateState((latestState) => ({
      ...latestState,
      count,
    }))
  })

  await command(1, 42)

  expect(registry.get(1).newState).toStrictEqual({
    count: 42,
    values: [],
  })
})

test('wrapAsyncCommand should apply updates to the latest state', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const state = createState()
  registry.set(1, state, state)
  const { promise: firstCommandStarted, resolve: notifyFirstCommandStarted } = Promise.withResolvers<void>()
  const { promise: waitForSecondCommand, resolve: continueFirstCommand } = Promise.withResolvers<void>()
  const command = registry.wrapAsyncCommand(async (context, value: string) => {
    if (value === 'first') {
      notifyFirstCommandStarted()
      await waitForSecondCommand
    }
    await context.updateState((latestState) => ({
      ...latestState,
      values: [...latestState.values, value],
    }))
  })

  const firstCommand = command(1, 'first')
  await firstCommandStarted
  await command(1, 'second')
  continueFirstCommand()
  await firstCommand

  expect(registry.get(1).newState.values).toStrictEqual(['second', 'first'])
})

test('wrapAsyncCommand getState should return the latest state', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const state = createState()
  registry.set(1, state, state)
  const command = registry.wrapAsyncCommand(async (context) => {
    await context.updateState((latestState) => ({
      ...latestState,
      count: latestState.count + 1,
    }))
    expect(context.getState().count).toBe(1)
  })

  await command(1)
})

test('wrapAsyncCommand should preserve the current state when the updater returns it', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const state = createState()
  registry.set(1, state, state)
  const command = registry.wrapAsyncCommand(async (context) => {
    await context.updateState((latestState) => latestState)
  })

  await command(1)

  expect(registry.get(1).newState).toBe(state)
})

test('wrapAsyncCommand should not update a replacement view with the same uid', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const state = createState()
  registry.set(1, state, state)
  const { promise: commandStarted, resolve: notifyCommandStarted } = Promise.withResolvers<void>()
  const { promise: waitForReplacement, resolve: continueCommand } = Promise.withResolvers<void>()
  const command = registry.wrapAsyncCommand(async (context) => {
    notifyCommandStarted()
    await waitForReplacement
    await context.updateState((latestState) => ({
      ...latestState,
      count: 42,
    }))
  })

  const pendingCommand = command(1)
  await commandStarted
  const replacementState: TestState = {
    count: 1,
    values: ['replacement'],
  }
  registry.set(1, replacementState, replacementState)
  continueCommand()
  await pendingCommand

  expect(registry.get(1).newState).toBe(replacementState)
})

test('wrapAsyncCommand should continue after the current view is rendered', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const state = createState()
  registry.set(1, state, state)
  const { promise: commandStarted, resolve: notifyCommandStarted } = Promise.withResolvers<void>()
  const { promise: waitForRender, resolve: continueCommand } = Promise.withResolvers<void>()
  const command = registry.wrapAsyncCommand(async (context) => {
    notifyCommandStarted()
    await waitForRender
    await context.updateState((latestState) => ({
      ...latestState,
      count: 42,
    }))
  })

  const pendingCommand = command(1)
  await commandStarted
  const currentState = registry.get(1).newState
  registry.set(1, currentState, currentState)
  continueCommand()
  await pendingCommand

  expect(registry.get(1).newState.count).toBe(42)
})

test('wrapAsyncCommand should propagate command errors', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const state = createState()
  registry.set(1, state, state)
  const command = registry.wrapAsyncCommand(async () => {
    throw new Error('command failed')
  })

  await expect(command(1)).rejects.toThrow('command failed')
})

test('wrapSerialCommand should run commands in invocation order', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const state = createState()
  registry.set(1, state, state)
  const { promise: firstCommandStarted, resolve: notifyFirstCommandStarted } = Promise.withResolvers<void>()
  const { promise: waitForFirstCommand, resolve: continueFirstCommand } = Promise.withResolvers<void>()
  const command = registry.wrapSerialCommand(async (currentState, value: string) => {
    if (value === 'first') {
      notifyFirstCommandStarted()
      await waitForFirstCommand
    }
    return {
      ...currentState,
      values: [...currentState.values, value],
    }
  })

  const firstCommand = command(1, 'first')
  await firstCommandStarted
  const secondCommand = command(1, 'second')
  continueFirstCommand()
  await Promise.all([firstCommand, secondCommand])

  expect(registry.get(1).newState.values).toStrictEqual(['first', 'second'])
})

test('wrapSerialCommand should continue the queue after a command error', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const state = createState()
  registry.set(1, state, state)
  const command = registry.wrapSerialCommand(async (currentState, value: string) => {
    if (value === 'first') {
      throw new Error('command failed')
    }
    return {
      ...currentState,
      values: [...currentState.values, value],
    }
  })

  const firstCommand = command(1, 'first')
  const secondCommand = command(1, 'second')
  await expect(firstCommand).rejects.toThrow('command failed')
  await secondCommand

  expect(registry.get(1).newState.values).toStrictEqual(['second'])
})

test('wrapSerialCommand should run queued commands against the current view lifecycle', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const state = createState()
  registry.set(1, state, state)
  const { promise: firstCommandStarted, resolve: notifyFirstCommandStarted } = Promise.withResolvers<void>()
  const { promise: waitForReplacement, resolve: continueFirstCommand } = Promise.withResolvers<void>()
  const command = registry.wrapSerialCommand(async (currentState, value: string) => {
    if (value === 'first') {
      notifyFirstCommandStarted()
      await waitForReplacement
    }
    return {
      ...currentState,
      values: [...currentState.values, value],
    }
  })

  const firstCommand = command(1, 'first')
  await firstCommandStarted
  const secondCommand = command(1, 'second')
  const replacementState: TestState = {
    count: 1,
    values: ['replacement'],
  }
  registry.set(1, replacementState, replacementState)
  continueFirstCommand()
  await Promise.all([firstCommand, secondCommand])

  expect(registry.get(1).newState).toStrictEqual({
    count: 1,
    values: ['replacement', 'second'],
  })
})

test('wrapSerialAsyncCommand should preserve invocation order and the rendered state baseline', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const state = createState()
  registry.set(1, state, state)
  const { promise: firstCommandStarted, resolve: notifyFirstCommandStarted } = Promise.withResolvers<void>()
  const { promise: waitForFirstCommand, resolve: continueFirstCommand } = Promise.withResolvers<void>()
  const command = registry.wrapSerialAsyncCommand(async (context, value: string) => {
    if (value === 'first') {
      notifyFirstCommandStarted()
      await waitForFirstCommand
    }
    await context.updateState((currentState) => ({
      ...currentState,
      values: [...currentState.values, value],
    }))
  })

  const firstCommand = command(1, 'first')
  await firstCommandStarted
  const secondCommand = command(1, 'second')
  continueFirstCommand()
  await Promise.all([firstCommand, secondCommand])

  expect(registry.get(1)).toStrictEqual({
    newState: {
      count: 0,
      values: ['first', 'second'],
    },
    oldState: state,
    scheduledState: {
      count: 0,
      values: ['first', 'second'],
    },
  })
})

test('wrapSerialAsyncCommand should isolate running updates from a replacement view', async () => {
  const registry = ViewletRegistry.create<TestState>()
  const state = createState()
  registry.set(1, state, state)
  const { promise: commandStarted, resolve: notifyCommandStarted } = Promise.withResolvers<void>()
  const { promise: waitForReplacement, resolve: continueCommand } = Promise.withResolvers<void>()
  const command = registry.wrapSerialAsyncCommand(async (context) => {
    notifyCommandStarted()
    await waitForReplacement
    await context.updateState((currentState) => ({
      ...currentState,
      count: 42,
    }))
  })

  const pendingCommand = command(1)
  await commandStarted
  const replacementState: TestState = {
    count: 1,
    values: ['replacement'],
  }
  registry.set(1, replacementState, replacementState)
  continueCommand()
  await pendingCommand

  expect(registry.get(1).newState).toBe(replacementState)
})

test.each([
  [false, 'dispose'],
  [true, 'dispose'],
  [false, 'clear'],
  [true, 'clear'],
] as const)('queued commands do not run against a recreated uid (async context: %s, reset: %s)', async (asyncContext, reset) => {
  const registry = ViewletRegistry.create<TestState>()
  const initial = createState()
  registry.set(1, initial, initial)
  const gate = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const executions: string[] = []
  const command = asyncContext
    ? registry.wrapSerialAsyncCommand(async (context, name: string, wait: boolean) => {
        executions.push(name)
        if (wait) {
          started.resolve()
          await gate.promise
        }
        await context.updateState((state) => ({ ...state, count: state.count + 1 }))
      })
    : registry.wrapSerialCommand(async (state, name: string, wait: boolean) => {
        executions.push(name)
        if (wait) {
          started.resolve()
          await gate.promise
        }
        return { ...state, count: state.count + 1 }
      })
  const running = command(1, 'running', true)
  await started.promise
  const stale = command(1, 'stale', false)
  if (reset === 'dispose') {
    registry.dispose(1)
  } else {
    registry.clear()
  }
  const recreated = createState()
  registry.set(1, recreated, recreated)
  await command(1, 'new', false)
  gate.resolve()
  await Promise.all([running, stale])
  expect(executions).toStrictEqual(['running', 'new'])
  expect(registry.get(1).newState.count).toBe(1)
})
