/*
 * Copyright (c) 2023-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

/**
 * What one person asked is not answered to the next.
 *
 * A request outlives the session it was made in: the person signs out, or
 * somebody else signs in, and the answer arrives after. Whoever asked would
 * then write it where the next person reads, in the query cache or in a
 * store. Asked through here, the late answer is refused instead.
 *
 * @module state/inSession
 */

import { iamStore } from './substates/IAMState';

/** The person who asked is not the one signed in any more. */
export class SessionChangedError extends Error {
  constructor() {
    super('The session this was asked in has ended.');
    this.name = 'SessionChangedError';
  }
}

/** The uid of the person signed in, `undefined` when nobody is. */
export const signedInUid = (): string | undefined =>
  iamStore.getState().user?.uid;

/**
 * Ask something for a person, and answer it to nobody else.
 *
 * What a visitor asked (`uid` undefined) belongs to nobody and is always
 * answered: signing in does not lose it.
 *
 * @param ask - The request.
 * @param uid - Who asks: the person signed in when not said.
 * @throws {SessionChangedError} When that person is not the one signed in,
 * before the request (which is then not sent) or after it, whatever it answered.
 */
export const inSession = async <T>(
  ask: () => Promise<T>,
  uid: string | undefined = signedInUid(),
): Promise<T> => {
  const refuseAnotherSession = () => {
    if (uid && signedInUid() !== uid) {
      throw new SessionChangedError();
    }
  };
  refuseAnotherSession();
  try {
    return await ask();
  } finally {
    // In `finally`: a late failure is not the next person's either (a late
    // 401 would sign them out).
    refuseAnotherSession();
  }
};
