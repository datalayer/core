/*
 * Copyright (c) 2023-2025 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * A deck's specification, as Spacer serves it: YAML.
 *
 * `GET /decks/{id}` inlines the specification as `model_s`, the YAML Spacer
 * stored. Saving sends it back as YAML too (`PUT /decks/{id}/model`, with
 * `Content-Type: application/yaml`): Spacer refuses any other type.
 *
 * @module hooks/deckSpec
 */

import { parse, stringify } from 'yaml';

/** What a deck's specification is sent as. */
export const DECK_SPEC_CONTENT_TYPE = 'application/yaml';

/** The value a deck's `model_s` holds, or `undefined` when it holds none. */
export const parseDeckSpec = (text: unknown): unknown => {
  if (typeof text !== 'string' || !text.trim()) {
    return undefined;
  }
  return parse(text);
};

/** A deck's specification as the YAML it is saved as: block style, keys in their order. */
export const stringifyDeckSpec = (spec: unknown): string =>
  stringify(spec, { lineWidth: 0 });
