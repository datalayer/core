/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as DatalayerApi from '../../DatalayerApi';
import {
  createSpaceFile,
  deleteSpaceFile,
  listSpaceFiles,
  readSpaceFile,
  renameSpaceFile,
  saveSpaceFile,
  SpaceFileRefused,
  spaceFileKindOf,
} from '../spaceFiles';

const AT = { baseUrl: 'https://spacer.test', token: 'token' };
const BASE = 'https://spacer.test/api/spacer/v1';

const spy = () => vi.spyOn(DatalayerApi, 'requestDatalayerAPI');

const formOf = (body: unknown): Record<string, unknown> =>
  Object.fromEntries((body as FormData).entries());

describe('space files', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('knows a deck, a board and a spreadsheet, and nothing else', () => {
    expect(spaceFileKindOf('deck')).toBe('deck');
    expect(spaceFileKindOf('board')).toBe('board');
    expect(spaceFileKindOf('spreadsheet')).toBe('spreadsheet');
    expect(spaceFileKindOf('notebook')).toBeUndefined();
    expect(spaceFileKindOf('document')).toBeUndefined();
    expect(spaceFileKindOf(undefined)).toBeUndefined();
  });

  it('lists the decks and the spreadsheets among the items of a space', async () => {
    const request = spy().mockResolvedValue({
      success: true,
      items: [
        { uid: 'n1', type_s: 'notebook', name_t: 'Notebook' },
        { uid: 'd1', type_s: 'deck', name_t: 'Roadmap', description_t: 'Q1' },
        { uid: 'l1', type_s: 'document', name_t: 'Notes' },
        { uid: 's1', type_s: 'spreadsheet', name_t: 'Budget' },
        { type_s: 'deck', name_t: 'No uid' },
      ],
    });

    expect(await listSpaceFiles(AT, 'space 1')).toEqual([
      { uid: 'd1', kind: 'deck', name: 'Roadmap', description: 'Q1' },
      { uid: 's1', kind: 'spreadsheet', name: 'Budget', description: '' },
    ]);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `${BASE}/spaces/space%201/items`,
        method: 'GET',
        token: 'token',
      }),
    );
  });

  it('creates a deck from a form, with no content', async () => {
    const request = spy().mockResolvedValue({
      success: true,
      deck: { uid: 'd1', name_t: 'Roadmap', description_t: 'Q1' },
    });

    const deck = await createSpaceFile(AT, {
      kind: 'deck',
      spaceUid: 'sp',
      name: 'Roadmap',
      description: 'Q1',
    });

    expect(deck).toEqual({
      uid: 'd1',
      kind: 'deck',
      name: 'Roadmap',
      description: 'Q1',
    });
    const sent = request.mock.calls[0][0];
    expect(sent.url).toBe(`${BASE}/decks`);
    expect(sent.method).toBe('POST');
    expect(formOf(sent.body)).toEqual({
      spaceId: 'sp',
      name: 'Roadmap',
      description: 'Q1',
      deckType: 'deck',
    });
  });

  it('creates a spreadsheet from its workbook, sent as a file', async () => {
    const request = spy().mockResolvedValue({
      success: true,
      document: { uid: 's1', name_t: 'Budget' },
    });

    const sheet = await createSpaceFile(AT, {
      kind: 'spreadsheet',
      spaceUid: 'sp',
      name: 'Budget',
      workbook: '{"sheets":[]}',
    });

    expect(sheet).toEqual({
      uid: 's1',
      kind: 'spreadsheet',
      name: 'Budget',
      description: '',
    });
    const sent = request.mock.calls[0][0];
    expect(sent.url).toBe(`${BASE}/lexicals`);
    const form = formOf(sent.body);
    expect(form.documentType).toBe('spreadsheet');
    expect(form.spaceId).toBe('sp');
    const file = form.file as File;
    expect(file.name).toBe('Budget.cells.json');
    expect(file.type).toBe('application/json');
    expect(file.size).toBe('{"sheets":[]}'.length);
  });

  it('refuses a spreadsheet with no workbook before asking Spacer', async () => {
    const request = spy();
    await expect(
      createSpaceFile(AT, { kind: 'spreadsheet', spaceUid: 'sp', name: 'B' }),
    ).rejects.toBeInstanceOf(SpaceFileRefused);
    expect(request).not.toHaveBeenCalled();
  });

  it('refuses an answer that names no item', async () => {
    spy().mockResolvedValue({ success: true, deck: {} });
    await expect(
      createSpaceFile(AT, { kind: 'deck', spaceUid: 'sp', name: 'R' }),
    ).rejects.toThrow('Datalayer answered no deck.');
  });

  it("reads a deck's YAML and a spreadsheet's workbook", async () => {
    const request = spy();
    request.mockResolvedValueOnce({
      success: true,
      deck: { uid: 'd1', type_s: 'deck', model_s: 'deck: {}\nslides: []\n' },
    });
    request.mockResolvedValueOnce({
      success: true,
      document: { uid: 's1', type_s: 'spreadsheet', model_s: '{"sheets":[]}' },
    });

    expect(await readSpaceFile(AT, 'deck', 'd1')).toBe(
      'deck: {}\nslides: []\n',
    );
    expect(await readSpaceFile(AT, 'spreadsheet', 's1')).toBe('{"sheets":[]}');
    expect(request.mock.calls[0][0].url).toBe(`${BASE}/decks/d1`);
    expect(request.mock.calls[1][0].url).toBe(`${BASE}/lexicals/s1`);
  });

  it('never reads a workbook from a document, nor empty content', async () => {
    const request = spy();
    request.mockResolvedValueOnce({
      success: true,
      document: { uid: 'l1', type_s: 'document', model_s: '{"root":{}}' },
    });
    request.mockResolvedValueOnce({
      success: true,
      deck: { uid: 'd1', type_s: 'deck', model_s: '  ' },
    });

    await expect(readSpaceFile(AT, 'spreadsheet', 'l1')).rejects.toThrow(
      'This item is not a spreadsheet.',
    );
    await expect(readSpaceFile(AT, 'deck', 'd1')).rejects.toThrow(
      'Datalayer answered no content for the deck.',
    );
  });

  it('creates, reads and saves a board as a deck is, on its own routes', async () => {
    const request = spy();
    request.mockResolvedValueOnce({
      success: true,
      board: { uid: 'b1', name_t: 'Launch', description_t: '' },
    });
    request.mockResolvedValueOnce({
      success: true,
      board: {
        uid: 'b1',
        type_s: 'board',
        model_s: 'board:\n  title: Launch\n',
      },
    });
    request.mockResolvedValueOnce({ success: true });

    expect(
      await createSpaceFile(AT, {
        kind: 'board',
        spaceUid: 'sp',
        name: 'Launch',
      }),
    ).toEqual({ uid: 'b1', kind: 'board', name: 'Launch', description: '' });
    const created = request.mock.calls[0][0];
    expect(created.url).toBe(`${BASE}/boards`);
    expect(Object.fromEntries((created.body as FormData).entries())).toEqual({
      spaceId: 'sp',
      name: 'Launch',
      description: '',
      boardType: 'board',
    });

    expect(await readSpaceFile(AT, 'board', 'b1')).toBe(
      'board:\n  title: Launch\n',
    );
    expect(request.mock.calls[1][0].url).toBe(`${BASE}/boards/b1`);

    await saveSpaceFile(AT, 'board', 'b1', 'board:\n  title: Launch\n');
    expect(request.mock.calls[2][0]).toEqual(
      expect.objectContaining({
        url: `${BASE}/boards/b1/model`,
        method: 'PUT',
        body: 'board:\n  title: Launch\n',
        headers: { 'Content-Type': 'application/yaml' },
      }),
    );
  });

  it("saves a deck's YAML as it is, and a workbook as a model", async () => {
    const request = spy().mockResolvedValue({ success: true });

    await saveSpaceFile(AT, 'deck', 'd1', 'slides: []\n');
    await saveSpaceFile(AT, 'spreadsheet', 's1', '{"sheets":[]}');

    expect(request.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        url: `${BASE}/decks/d1/model`,
        method: 'PUT',
        body: 'slides: []\n',
        headers: { 'Content-Type': 'application/yaml' },
      }),
    );
    expect(request.mock.calls[1][0]).toEqual(
      expect.objectContaining({
        url: `${BASE}/lexicals/s1/model`,
        method: 'PUT',
        body: { model: { sheets: [] } },
      }),
    );
  });

  it('sends nothing when a workbook is not JSON', async () => {
    const request = spy().mockResolvedValue({ success: true });
    await expect(saveSpaceFile(AT, 'spreadsheet', 's1', 'x')).rejects.toThrow(
      'The spreadsheet was not saved: its workbook is not JSON.',
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("says Spacer's sentence when a save is answered success: false", async () => {
    spy().mockResolvedValue({
      success: false,
      message: 'The deck has no slides.',
    });
    await expect(saveSpaceFile(AT, 'deck', 'd1', 'x')).rejects.toThrow(
      'The deck has no slides.',
    );
  });

  it('says what did not happen when the refusal gives no reason', async () => {
    spy().mockResolvedValue({ success: false });
    await expect(saveSpaceFile(AT, 'spreadsheet', 's1', '{}')).rejects.toThrow(
      'The spreadsheet was not saved.',
    );
    await expect(deleteSpaceFile(AT, 's1')).rejects.toThrow(
      'The item was not deleted.',
    );
  });

  it('renames each kind through its own route', async () => {
    const request = spy().mockResolvedValue({ success: true });

    await renameSpaceFile(AT, 'deck', 'd1', 'Plan', 'Q2');
    await renameSpaceFile(AT, 'spreadsheet', 's1', 'Costs', '');

    expect(request.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        url: `${BASE}/decks/d1`,
        method: 'PUT',
        body: { name: 'Plan', description: 'Q2' },
      }),
    );
    expect(request.mock.calls[1][0]).toEqual(
      expect.objectContaining({
        url: `${BASE}/lexicals/s1`,
        method: 'PUT',
        body: { name: 'Costs', description: '' },
      }),
    );
  });

  it('deletes an item of a space', async () => {
    const request = spy().mockResolvedValue({ success: true });
    await deleteSpaceFile(AT, 'd/1');
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `${BASE}/spaces/items/d%2F1`,
        method: 'DELETE',
      }),
    );
  });
});
