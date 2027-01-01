/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * The decks, the boards and the spreadsheets of a space, as Spacer keeps them.
 *
 * A deck is an item of type `deck` whose content is its specification, as
 * YAML: it has routes of its own (`/decks`). A board is an item of type
 * `board`, kept the same way (`/boards`). A spreadsheet is an item of
 * type `spreadsheet` whose content is its workbook, as JSON: it is created,
 * read, renamed and saved through the documents routes (`/lexicals`,
 * `documentType=spreadsheet`). All are listed among the items of their
 * space and deleted as any item is.
 *
 * Every answer of these routes carries `success: true`; some refusals are
 * answered 200 with `success: false` and the reason, which is thrown as a
 * {@link SpaceFileRefused}.
 *
 * @module api/spacer/spaceFiles
 */

import {
  spacerRequest,
  spacerSegment,
  type SpacerClientOptions,
  type SpacerRequestInit,
} from './request';

/** The kinds of file a space holds beside its notebooks and documents. */
export const SPACE_FILE_KINDS = ['deck', 'board', 'spreadsheet'] as const;

/** A kind of space file: also what Spacer calls the item (`type_s`). */
export type SpaceFileKind = (typeof SPACE_FILE_KINDS)[number];

/** A deck, a board or a spreadsheet of a space. */
export interface SpaceFile {
  uid: string;
  kind: SpaceFileKind;
  name: string;
  description: string;
}

/** What a new space file is made of. */
export interface SpaceFileCreation {
  kind: SpaceFileKind;
  /** The space that takes it. */
  spaceUid: string;
  name: string;
  description?: string;
  /**
   * A spreadsheet's first workbook, as JSON: Spacer creates a spreadsheet
   * from its workbook only. A deck and a board start from Spacer's own
   * starter.
   */
  workbook?: string;
}

/** Spacer refused: the message is its sentence, or what did not happen. */
export class SpaceFileRefused extends Error {
  constructor(sentence: string) {
    super(sentence);
    this.name = 'SpaceFileRefused';
  }
}

/**
 * What a specification (a deck's, a board's) is sent as: Spacer refuses any
 * other type.
 */
const SPEC_CONTENT_TYPE = 'application/yaml';

/**
 * The kinds whose content is a specification, as YAML, with routes of their
 * own: the route's segment, which is also the form field's prefix and the
 * answer's field (`decks`, `deckType`, `deck`).
 */
const SPEC_ROUTES: Partial<Record<SpaceFileKind, string>> = {
  deck: 'decks',
  board: 'boards',
};

type Raw = Record<string, unknown>;

const record = (value: unknown): Raw =>
  value && typeof value === 'object' ? (value as Raw) : {};

/** The route of an item of a kind, by its uid. */
const routeOf = (kind: SpaceFileKind, uid: string): string =>
  `/${SPEC_ROUTES[kind] ?? 'lexicals'}/${spacerSegment(uid)}`;

/** The field of an answer that holds the item of a kind. */
const fieldOf = (kind: SpaceFileKind): string =>
  SPEC_ROUTES[kind] ? kind : 'document';

/**
 * The kind of space file an item type is.
 *
 * @param itemType - An item's `type_s`.
 * @returns The kind, or undefined for a notebook, a document or any other item.
 */
export const spaceFileKindOf = (itemType: unknown): SpaceFileKind | undefined =>
  SPACE_FILE_KINDS.find(kind => kind === itemType);

/**
 * One request whose answer must say `success: true`.
 *
 * @throws {SpaceFileRefused} With Spacer's sentence, or `failure` when it gave none.
 */
const ask = async (
  options: SpacerClientOptions,
  path: string,
  failure: string,
  init: SpacerRequestInit = {},
): Promise<Raw> => {
  const answer = record(await spacerRequest<unknown>(options, path, init));
  if (answer.success !== true) {
    throw new SpaceFileRefused(
      typeof answer.message === 'string' && answer.message
        ? answer.message
        : failure,
    );
  }
  return answer;
};

const fileOf = (kind: SpaceFileKind, raw: Raw): SpaceFile => {
  if (typeof raw.uid !== 'string' || !raw.uid) {
    throw new SpaceFileRefused(`Datalayer answered no ${kind}.`);
  }
  return {
    uid: raw.uid,
    kind,
    name: typeof raw.name_t === 'string' ? raw.name_t : '',
    description: typeof raw.description_t === 'string' ? raw.description_t : '',
  };
};

/**
 * The decks, the boards and the spreadsheets of a space, in the order Spacer
 * lists its items.
 *
 * @param options - The Spacer origin and the caller's token.
 * @param spaceUid - The space.
 * @returns Its decks, boards and spreadsheets.
 */
export const listSpaceFiles = async (
  options: SpacerClientOptions,
  spaceUid: string,
): Promise<SpaceFile[]> => {
  const answer = await ask(
    options,
    `/spaces/${spacerSegment(spaceUid)}/items`,
    'The items of the space were not listed.',
  );
  const files: SpaceFile[] = [];
  for (const item of Array.isArray(answer.items) ? answer.items : []) {
    const raw = record(item);
    const kind = spaceFileKindOf(raw.type_s);
    if (kind && raw.uid) {
      files.push(fileOf(kind, raw));
    }
  }
  return files;
};

/**
 * Creates a deck, a board or a spreadsheet in a space.
 *
 * @param options - The Spacer origin and the caller's token.
 * @param creation - The kind, the space, the name; a spreadsheet's workbook.
 * @returns The item created.
 * @throws {SpaceFileRefused} When a spreadsheet is given no workbook, or Spacer refuses.
 */
export const createSpaceFile = async (
  options: SpacerClientOptions,
  creation: SpaceFileCreation,
): Promise<SpaceFile> => {
  const { kind, spaceUid, name, description = '', workbook } = creation;
  const form = new FormData();
  form.append('spaceId', spaceUid);
  form.append('name', name);
  form.append('description', description);
  const segment = SPEC_ROUTES[kind];
  if (segment) {
    form.append(`${kind}Type`, kind);
    const answer = await ask(
      options,
      `/${segment}`,
      `The ${kind} was not created.`,
      { method: 'POST', body: form },
    );
    return fileOf(kind, record(answer[kind]));
  }
  if (!workbook) {
    throw new SpaceFileRefused(
      'A spreadsheet is created from its workbook: none was given.',
    );
  }
  form.append('documentType', 'spreadsheet');
  form.append(
    'file',
    new Blob([workbook], { type: 'application/json' }),
    `${name}.cells.json`,
  );
  const answer = await ask(
    options,
    '/lexicals',
    'The spreadsheet was not created.',
    { method: 'POST', body: form },
  );
  return fileOf(kind, record(answer.document));
};

/**
 * The content of a deck, a board or a spreadsheet.
 *
 * @param options - The Spacer origin and the caller's token.
 * @param kind - The item's kind.
 * @param uid - The item.
 * @returns The specification's YAML or the workbook's JSON, as Spacer stores it.
 * @throws {SpaceFileRefused} When the item is not of the kind, or holds no content.
 */
export const readSpaceFile = async (
  options: SpacerClientOptions,
  kind: SpaceFileKind,
  uid: string,
): Promise<string> => {
  const answer = await ask(
    options,
    routeOf(kind, uid),
    `The ${kind} was not read.`,
  );
  const item = record(answer[fieldOf(kind)]);
  // The documents route answers any document: a workbook is read from a
  // spreadsheet only, never from a document an editor would then overwrite.
  if (item.type_s !== kind) {
    throw new SpaceFileRefused(`This item is not a ${kind}.`);
  }
  if (typeof item.model_s !== 'string' || !item.model_s.trim()) {
    throw new SpaceFileRefused(
      `Datalayer answered no content for the ${kind}.`,
    );
  }
  return item.model_s;
};

/** A workbook's JSON, read: the documents route takes the object, not its text. */
const workbookOf = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new SpaceFileRefused(
      'The spreadsheet was not saved: its workbook is not JSON.',
    );
  }
};

/**
 * Saves the content of a deck, a board or a spreadsheet, whole.
 *
 * @param options - The Spacer origin and the caller's token.
 * @param kind - The item's kind.
 * @param uid - The item.
 * @param text - The specification's YAML or the workbook's JSON.
 * @throws {SpaceFileRefused} With Spacer's sentence when it refuses the
 * content; before anything is sent when a workbook is not JSON.
 */
export const saveSpaceFile = async (
  options: SpacerClientOptions,
  kind: SpaceFileKind,
  uid: string,
  text: string,
): Promise<void> => {
  await ask(
    options,
    `${routeOf(kind, uid)}/model`,
    `The ${kind} was not saved.`,
    SPEC_ROUTES[kind]
      ? {
          method: 'PUT',
          body: text,
          headers: { 'Content-Type': SPEC_CONTENT_TYPE },
        }
      : { method: 'PUT', body: { model: workbookOf(text) } },
  );
};

/**
 * Renames a deck, a board or a spreadsheet.
 *
 * @param options - The Spacer origin and the caller's token.
 * @param kind - The item's kind.
 * @param uid - The item.
 * @param name - Its new name.
 * @param description - Its description, new or kept.
 */
export const renameSpaceFile = async (
  options: SpacerClientOptions,
  kind: SpaceFileKind,
  uid: string,
  name: string,
  description: string,
): Promise<void> => {
  await ask(options, routeOf(kind, uid), `The ${kind} was not renamed.`, {
    method: 'PUT',
    body: { name, description },
  });
};

/**
 * Deletes a deck, a board or a spreadsheet from its space.
 *
 * @param options - The Spacer origin and the caller's token.
 * @param uid - The item.
 */
export const deleteSpaceFile = async (
  options: SpacerClientOptions,
  uid: string,
): Promise<void> => {
  await ask(
    options,
    `/spaces/items/${spacerSegment(uid)}`,
    'The item was not deleted.',
    { method: 'DELETE' },
  );
};
