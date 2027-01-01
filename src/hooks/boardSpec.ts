/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * A board's specification, as Spacer serves it: YAML.
 *
 * `GET /boards/{id}` inlines the specification as `model_s`, the YAML Spacer
 * stored. Saving sends it back as YAML too (`PUT /boards/{id}/model`, with
 * `Content-Type: application/yaml`): Spacer refuses any other type.
 *
 * @module hooks/boardSpec
 */

import { parse, stringify } from 'yaml';

/** What a board's specification is sent as. */
export const BOARD_SPEC_CONTENT_TYPE = 'application/yaml';

/** The value a board's `model_s` holds, or `undefined` when it holds none. */
export const parseBoardSpec = (text: unknown): unknown => {
  if (typeof text !== 'string' || !text.trim()) {
    return undefined;
  }
  return parse(text);
};

/** A board's specification as the YAML it is saved as: block style, keys in their order. */
export const stringifyBoardSpec = (spec: unknown): string =>
  stringify(spec, { lineWidth: 0 });
