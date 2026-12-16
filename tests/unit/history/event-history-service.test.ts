import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createInitialState, type CounterState } from '../../../src/core/counter/counter-state.js';
import type { DomainEvent } from '../../../src/core/events/domain-event.js';
import {
  createEventHistoryService,
  type EventHistoryService,
} from '../../../src/core/history/event-history-service.js';
import {
  buildManualActionEntry,
  type ManualActionEntry,
} from '../../../src/core/history/manual-action-entry.js';
import { createLogger, type LogSink } from '../../../src/core/logging/logger.js';

const SILENT_SINK: LogSink = { name: 'silencieux', write: () => undefined };

function makeEvent(overrides: Partial<DomainEvent> = {}): DomainEvent {
  return {
    id: 'evt-1',
    type: 'sub',
    tier: 'tier1',
    occurredAt: 1_700_000_000_000,
    userId: '42',
    userName: 'Viewer',
    source: 'eventsub',
    ...overrides,
  } as DomainEvent;
}

function makeAction(id: string): ManualActionEntry {
  return buildManualActionEntry({
    id,
    recordedAt: 1_700_000_100_000,
    actor: { origin: 'chat', userId: '77', userName: 'Modo' },
    gesture: { action: 'counter.pause' },
    effect: { remainingMsAfter: 3_600_000, goalCountAfter: null },
  });
}

describe('createEventHistoryService', () => {
  let directory: string;
  let service: EventHistoryService;
  let state: CounterState;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'chronocast-history-'));
    state = createInitialState({ initialMs: 43_200_000, now: 1_700_000_000_000 });

    service = createEventHistoryService({
      directory,
      logger: createLogger({ level: 'error', sinks: [SILENT_SINK] }),
      retentionDays: 90,
      now: () => new Date('2026-08-01T10:00:00.000Z'),
    });
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('consigne un événement crédité', async () => {
    await service.record(
      makeEvent(),
      { seconds: 180, applied: true, reason: 'sub tier1' },
      state,
      0,
    );

    const entries = await service.list(10);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: 'evt-1',
      type: 'sub',
      userName: 'Viewer',
      rewardSeconds: 180,
      applied: true,
      reason: 'sub tier1',
    });
  });

  it('consigne aussi un événement non crédité', async () => {
    await service.record(
      makeEvent({ id: 'evt-2' }),
      { seconds: 0, applied: false, reason: 'plafond par événement atteint' },
      state,
      0,
    );

    expect((await service.list(10))[0]).toMatchObject({ applied: false, rewardSeconds: 0 });
  });

  it("conserve le temps restant d'après l'événement", async () => {
    await service.record(makeEvent(), { seconds: 180, applied: true, reason: 'sub' }, state, 0);

    expect((await service.list(10))[0]).toMatchObject({ remainingMsAfter: state.remainingMs });
  });

  it('enregistre les points que le soutien a rapportés à la barre', async () => {
    await service.record(makeEvent(), { seconds: 180, applied: true, reason: 'sub' }, state, 500);

    expect((await service.list(1))[0]).toMatchObject({ kind: 'support', goalPoints: 500 });
  });

  it('marque un soutien consigné de la nature « support »', async () => {
    await service.record(makeEvent(), { seconds: 180, applied: true, reason: 'sub' }, state, 0);

    expect((await service.list(1))[0]).toMatchObject({ kind: 'support', id: 'evt-1' });
  });

  it('relit à l’identique, comme un soutien, une ligne écrite avant les gestes manuels', async () => {
    const legacy = {
      id: 'evt-ancien',
      type: 'gift',
      occurredAt: 1,
      recordedAt: 2,
      userId: '9',
      userName: 'Ancien',
      source: 'manual',
      detail: 5,
      rewardSeconds: 900,
      applied: true,
      reason: 'gift',
      remainingMsAfter: 1_000,
    };
    await writeFile(join(directory, 'events-2026-07-31.jsonl'), `${JSON.stringify(legacy)}\n`);

    expect(await service.list(10)).toEqual([{ kind: 'support', ...legacy }]);
  });

  it('rend tout ce qui a été consigné depuis un instant, du plus ancien au plus récent', async () => {
    let today = new Date('2026-08-01T10:00:00.000Z');
    const dated = createEventHistoryService({
      directory,
      logger: createLogger({ level: 'error', sinks: [SILENT_SINK] }),
      retentionDays: 90,
      now: () => today,
    });
    const reward = { seconds: 60, applied: true, reason: 'sub' };

    await dated.record(makeEvent({ id: 'avant' }), reward, state, 500);
    today = new Date('2026-08-01T12:00:00.000Z');
    await dated.record(makeEvent({ id: 'pendant-1' }), reward, state, 500);
    today = new Date('2026-08-02T09:00:00.000Z');
    await dated.recordAction({ ...makeAction('pendant-2'), recordedAt: today.getTime() });
    await dated.record(makeEvent({ id: 'pendant-3' }), reward, state, 500);

    const since = await dated.listSince(Date.parse('2026-08-01T11:00:00.000Z'));

    expect(since.map((entry) => entry.id)).toEqual(['pendant-1', 'pendant-2', 'pendant-3']);
  });

  it('ne plafonne pas le nombre de lignes lues depuis un instant', async () => {
    for (let index = 0; index < 600; index += 1) {
      await service.record(
        makeEvent({ id: `evt-${String(index)}` }),
        { seconds: 1, applied: true, reason: 'sub' },
        state,
        0,
      );
    }

    expect(await service.listSince(0)).toHaveLength(600);
  });

  it('consigne un geste manuel tel quel', async () => {
    const action = makeAction('action-1');

    await service.recordAction(action);

    expect(await service.list(10)).toEqual([action]);
  });

  it('mêle soutiens et gestes, du plus récent au plus ancien', async () => {
    await service.record(makeEvent(), { seconds: 60, applied: true, reason: 'sub' }, state, 0);
    await service.recordAction(makeAction('action-1'));
    await service.record(
      makeEvent({ id: 'evt-2' }),
      { seconds: 60, applied: true, reason: 'sub' },
      state,
      0,
    );

    expect((await service.list(10)).map((entry) => entry.id)).toEqual([
      'evt-2',
      'action-1',
      'evt-1',
    ]);
  });

  it('écarte un geste mal formé sans perdre les autres lignes', async () => {
    await service.recordAction(makeAction('action-1'));

    const [file] = await readdir(directory);
    const malformed = { kind: 'action', id: 'action-x', gesture: { action: 'config.import' } };
    await writeFile(join(directory, file ?? ''), `${JSON.stringify(malformed)}\n`, { flag: 'a' });

    await service.recordAction(makeAction('action-2'));

    expect((await service.list(10)).map((entry) => entry.id)).toEqual(['action-2', 'action-1']);
  });

  it("n'interrompt jamais un geste si l'écriture de sa trace échoue", async () => {
    const broken = createEventHistoryService({
      directory: join(directory, 'fichier-occupant'),
      logger: createLogger({ level: 'error', sinks: [SILENT_SINK] }),
      retentionDays: 90,
    });

    await writeFile(join(directory, 'fichier-occupant'), 'ce n’est pas un répertoire', 'utf8');

    await expect(broken.recordAction(makeAction('action-1'))).resolves.toBeUndefined();
  });

  it('rend les entrées de la plus récente à la plus ancienne', async () => {
    for (const id of ['evt-1', 'evt-2', 'evt-3']) {
      await service.record(makeEvent({ id }), { seconds: 60, applied: true, reason: 'sub' }, state, 0);
    }

    expect((await service.list(10)).map((entry) => entry.id)).toEqual([
      'evt-3',
      'evt-2',
      'evt-1',
    ]);
  });

  it('respecte la limite demandée', async () => {
    for (const id of ['evt-1', 'evt-2', 'evt-3']) {
      await service.record(makeEvent({ id }), { seconds: 60, applied: true, reason: 'sub' }, state, 0);
    }

    expect(await service.list(2)).toHaveLength(2);
  });

  it('renvoie une liste vide sur une installation neuve', async () => {
    expect(await service.list(10)).toEqual([]);
  });

  it('conserve les particularités de chaque type', async () => {
    await service.record(
      makeEvent({ id: 'evt-bits', type: 'bits', bits: 500 }),
      { seconds: 360, applied: true, reason: 'bits' },
      state,
      0,
    );

    expect((await service.list(1))[0]).toMatchObject({ type: 'bits', detail: 500 });
  });

  it('consigne une commande de chat, son nom et sa provenance', async () => {
    await service.record(
      makeEvent({
        id: 'evt-cmd',
        type: 'command',
        command: 'addtime',
        seconds: 300,
        source: 'chat-command',
      }),
      { seconds: 300, applied: true, reason: 'commande !addtime' },
      state,
      0,
    );

    expect((await service.list(1))[0]).toMatchObject({
      type: 'command',
      detail: 'addtime',
      source: 'chat-command',
      rewardSeconds: 300,
    });
  });

  it('ignore une ligne corrompue sans perdre les autres', async () => {
    await service.record(makeEvent(), { seconds: 60, applied: true, reason: 'sub' }, state, 0);

    const [file] = await readdir(directory);
    await writeFile(join(directory, file ?? ''), '{ tronqué\n', { flag: 'a' });

    await service.record(
      makeEvent({ id: 'evt-2' }),
      { seconds: 60, applied: true, reason: 'sub' },
      state,
      0,
    );

    expect((await service.list(10)).map((entry) => entry.id)).toEqual(['evt-2', 'evt-1']);
  });

  it('écarte une entrée héritée de raid sans perdre les autres', async () => {
    await service.record(makeEvent(), { seconds: 60, applied: true, reason: 'sub' }, state, 0);

    const [file] = await readdir(directory);
    const legacy = {
      id: 'evt-raid',
      type: 'raid',
      occurredAt: 1,
      recordedAt: 1,
      userId: '1',
      userName: 'Raideur',
      source: 'eventsub',
      detail: 42,
      rewardSeconds: 84,
      applied: true,
      reason: 'raid',
      remainingMsAfter: 1_000,
    };
    await writeFile(join(directory, file ?? ''), `${JSON.stringify(legacy)}\n`, { flag: 'a' });

    await service.record(
      makeEvent({ id: 'evt-2' }),
      { seconds: 60, applied: true, reason: 'sub' },
      state,
      0,
    );

    expect((await service.list(10)).map((entry) => entry.id)).toEqual(['evt-2', 'evt-1']);
  });

  it("n'interrompt jamais le subathon si l'écriture échoue", async () => {
    const broken = createEventHistoryService({
      directory: join(directory, 'fichier-occupant'),
      logger: createLogger({ level: 'error', sinks: [SILENT_SINK] }),
      retentionDays: 90,
    });

    await writeFile(join(directory, 'fichier-occupant'), 'ce n’est pas un répertoire', 'utf8');

    await expect(
      broken.record(makeEvent(), { seconds: 60, applied: true, reason: 'sub' }, state, 0),
    ).resolves.toBeUndefined();
  });

  it('purge les journaux au-delà de la rétention', async () => {
    await service.record(makeEvent(), { seconds: 60, applied: true, reason: 'sub' }, state, 0);

    await expect(service.purge()).resolves.toBeTypeOf('number');
  });
});
