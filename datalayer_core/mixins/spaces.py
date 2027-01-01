# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""Reading the spaces of a user, and the items they hold."""

import json
from typing import Any
from urllib.parse import quote

#: What a space is shared at, the least first; each includes the ones before
#: it. The web application says them "Can view", "Can edit" and "Can run".
SHARING_LEVELS = ("view", "update", "execute")

#: The kinds of who a space is shared with, and the list each is sent under.
SHARING_KINDS = {
    "user": "userUids",
    "team": "teamUids",
    "organization": "organizationUids",
}

#: The artifacts created in a space, each with the spacer's route for it (it is
#: created at ``/<route>``, read and renamed at ``/<route>/<uid>``, written at
#: ``/<route>/<uid>/model``), the form field naming its type, and the key its
#: answer comes back under. A document and a spreadsheet are both kept at
#: ``/lexicals``.
ARTIFACT_KINDS = {
    "notebook": ("notebooks", "notebookType", "notebook"),
    "document": ("lexicals", "documentType", "document"),
    "spreadsheet": ("lexicals", "documentType", "document"),
    "deck": ("decks", "deckType", "deck"),
    "board": ("boards", "boardType", "board"),
}

#: The file name extension and the media type an artifact's raw content is
#: uploaded with: the spacer keeps a deck and a board as YAML, the others as
#: JSON.
ARTIFACT_UPLOADS = {
    "notebook": (".ipynb", "application/json"),
    "document": (".docs", "application/json"),
    "spreadsheet": (".cells.json", "application/json"),
    "deck": (".yaml", "application/yaml"),
    "board": (".board", "application/yaml"),
}

#: The artifact an item of a space is, by its ``type_s``.
ARTIFACT_OF_ITEM_TYPE = {
    "notebook": "notebook",
    "document": "document",
    "spreadsheet": "spreadsheet",
    "deck": "deck",
    "board": "board",
}


def starter_workbook(name: str) -> dict[str, Any]:
    """
    The workbook a new spreadsheet starts from, as the web application gives it.

    One sheet, a header row and a total that is a formula. A notebook, a
    document and a deck are given their starter by the spacer; a spreadsheet
    is created from the workbook its client sends.

    Parameters
    ----------
    name : str
        The spreadsheet's name, written in its first cell.

    Returns
    -------
    dict
        A Cells workbook, format version 1.
    """
    return {
        "version": 1,
        "sheets": [
            {
                "id": "sheet1",
                "name": "Sheet1",
                "rows": {
                    "0": {"cells": {"0": {"v": name}}},
                    "2": {
                        "cells": {
                            "0": {"v": "Item"},
                            "1": {"v": "Quantity"},
                            "2": {"v": "Price"},
                            "3": {"v": "Amount"},
                        }
                    },
                    "3": {
                        "cells": {
                            "0": {"v": "Apples"},
                            "1": {"v": 3},
                            "2": {"v": 0.5},
                            "3": {"f": "B4*C4"},
                        }
                    },
                    "4": {
                        "cells": {
                            "0": {"v": "Pears"},
                            "1": {"v": 2},
                            "2": {"v": 0.75},
                            "3": {"f": "B5*C5"},
                        }
                    },
                    "5": {"cells": {"0": {"v": "Total"}, "3": {"f": "SUM(D4:D5)"}}},
                },
            }
        ],
    }


def _refused(error: RuntimeError) -> dict[str, Any]:
    """A failed request as an answer: the service's own sentence when it gave one."""
    cause = getattr(error.__cause__, "response", None)
    if cause is not None:
        try:
            body = cause.json()
        except ValueError:
            body = None
        if isinstance(body, dict):
            said = body.get("message") or body.get("detail")
            if isinstance(said, str) and said:
                return {
                    "success": False,
                    "message": said,
                    "status": cause.status_code,
                }
        return {"success": False, "message": str(error), "status": cause.status_code}
    return {"success": False, "message": str(error)}


class SpacesListMixin:
    """Mixin for listing spaces in Datalayer."""

    def _list_spaces(self) -> dict[str, Any]:
        """
        List the spaces of the authenticated user.

        Each space carries its members, never its items: those are listed
        per space (``_list_space_items``) or across spaces by type
        (``_list_items_of_type``).

        Returns
        -------
        dict
            The platform response, carrying a ``spaces`` list on success.
        """
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/spaces/users/me".format(self.urls.spacer_url),  # type: ignore
                method="GET",
            )
            return response.json()
        except RuntimeError as e:
            return {"success": False, "message": str(e)}

    def _list_items_of_type(self, item_type: str) -> dict[str, Any]:
        """
        List the caller's items of one type, across their spaces, in one call.

        Parameters
        ----------
        item_type : str
            The type of item: ``notebook``, ``document``, ``deck`` and so on.

        Returns
        -------
        dict
            The platform response, carrying the ``items``, each naming its
            space in ``space_uid``.
        """
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/spaces/items/types/{}".format(
                    self.urls.spacer_url,  # type: ignore[attr-defined]
                    quote(item_type, safe=""),
                ),
                method="GET",
            )
            return response.json()
        except RuntimeError as e:
            return _refused(e)

    def _create_space(
        self,
        handle: str,
        name: str,
        description: str = "",
        variant: str = "default",
        public: bool = False,
        organization_uid: str | None = None,
        team_uid: str | None = None,
    ) -> dict[str, Any]:
        """
        Create a space for the authenticated user, or for one of its teams or organizations.

        Parameters
        ----------
        handle : str
            The space's handle, unique in its account scope.
        name : str
            Its display name.
        description : str
            What it is for.
        variant : str
            ``default``, ``project`` or ``course``.
        public : bool
            Whether anyone may view it.
        organization_uid : str, optional
            The organization owning it.
        team_uid : str, optional
            The team owning it.

        Returns
        -------
        dict
            The platform response, carrying the created ``space`` on success
            and the platform's refusal as ``message`` otherwise.
        """
        body: dict[str, Any] = {
            "spaceHandle": handle,
            "name": name,
            "description": description,
            "variant": variant,
            "public": public,
            "visibility": "public" if public else "private",
        }
        if organization_uid:
            body["organizationId"] = organization_uid
        if team_uid:
            body["teamId"] = team_uid
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/spaces".format(self.urls.spacer_url),  # type: ignore
                method="POST",
                json=body,
            )
            return response.json()
        except RuntimeError as e:
            # A refusal (409 on a taken handle) carries the spacer's own words.
            refused = _refused(e)
            return {"success": False, "message": refused["message"]}

    def _get_space_by_handle(
        self, account_handle: str, space_handle: str
    ) -> dict[str, Any]:
        """
        Read one space by the handle of its account and its own handle.

        One direct lookup: no listing of the account's spaces.

        Parameters
        ----------
        account_handle : str
            The handle of the person or organization the space belongs to.
        space_handle : str
            The space's handle.

        Returns
        -------
        dict
            The platform response, carrying the ``space`` when there is one
            the caller may view, and ``None`` otherwise.
        """
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/layouts/accounts/{}/spaces/{}".format(
                    self.urls.spacer_url,  # type: ignore[attr-defined]
                    quote(account_handle, safe=""),
                    quote(space_handle, safe=""),
                ),
                method="GET",
            )
            return response.json()
        except RuntimeError as e:
            return _refused(e)

    def _list_space_items(self, space_uid: str) -> dict[str, Any]:
        """
        List what a space holds: its notebooks, documents, spreadsheets, decks and boards.

        Parameters
        ----------
        space_uid : str
            The space's uid.

        Returns
        -------
        dict
            The platform response, carrying the ``items`` the caller may open.
        """
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/spaces/{}/items".format(
                    self.urls.spacer_url,  # type: ignore[attr-defined]
                    quote(space_uid, safe=""),
                ),
                method="GET",
            )
            return response.json()
        except RuntimeError as e:
            return _refused(e)

    def _list_shared_with_me(self, limit: int = 200) -> dict[str, Any]:
        """
        List what other people shared with the caller.

        Parameters
        ----------
        limit : int
            The most items answered, 200 at most.

        Returns
        -------
        dict
            The platform response: the shared ``spaces``, a page of ``items``
            (those shared one by one and those the shared spaces hold), each
            with its ``role`` and how it reached the caller (``via``), the
            ``counts`` per type and ``nextCursor`` when there are more items.
        """
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/sharing/shared-with-me".format(
                    self.urls.spacer_url  # type: ignore[attr-defined]
                ),
                method="GET",
                params={"limit": limit},
            )
            return response.json()
        except RuntimeError as e:
            return _refused(e)

    def _space_sharing(self, space_uid: str) -> dict[str, Any]:
        """
        Read who a space is shared with, per level and kind. Its owner's to see.

        Parameters
        ----------
        space_uid : str
            The space's uid.

        Returns
        -------
        dict
            The platform response, carrying ``sharing.access`` on success.
        """
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/spaces/{}/sharing".format(
                    self.urls.spacer_url,  # type: ignore[attr-defined]
                    quote(space_uid, safe=""),
                ),
                method="GET",
            )
            return response.json()
        except RuntimeError as e:
            return _refused(e)

    def _share_space(self, space_uid: str, access: dict[str, Any]) -> dict[str, Any]:
        """
        Replace the lists named of who a space is shared with.

        Parameters
        ----------
        space_uid : str
            The space's uid.
        access : dict
            Per level (``view``, ``update``, ``execute``), the lists to
            replace (``userUids``, ``teamUids``, ``organizationUids``). A list
            left out keeps what the space has.

        Returns
        -------
        dict
            The platform response, carrying the new ``sharing.access``.
        """
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/spaces/{}/sharing".format(
                    self.urls.spacer_url,  # type: ignore[attr-defined]
                    quote(space_uid, safe=""),
                ),
                method="PUT",
                json={"access": access},
            )
            return response.json()
        except RuntimeError as e:
            return _refused(e)

    def _create_space_artifact(
        self,
        kind: str,
        space_uid: str,
        name: str,
        description: str = "",
        content: bytes | None = None,
    ) -> dict[str, Any]:
        """
        Create a notebook, a document, a spreadsheet, a deck or a board in a space.

        Without ``content``, each starts as the web application starts a new
        one: the spacer's starter for a notebook, a document, a deck and a board,
        ``starter_workbook`` for a spreadsheet.

        Parameters
        ----------
        kind : str
            ``notebook``, ``document``, ``spreadsheet``, ``deck`` or ``board``.
        space_uid : str
            The uid of the space it is created in.
        name : str
            Its name.
        description : str
            What it is for.
        content : bytes, optional
            Its raw content: the nbformat JSON of a notebook, the Lexical
            state JSON of a document, the workbook JSON of a spreadsheet,
            the YAML specification of a deck or a board.

        Returns
        -------
        dict
            The platform response, carrying the created ``artifact`` on
            success and the platform's refusal as ``message`` otherwise.
        """
        collection, type_field, answer_key = ARTIFACT_KINDS[kind]
        # Form fields: every one a part of a multipart body.
        parts: dict[str, Any] = {
            "name": (None, name),
            "description": (None, description),
            "spaceId": (None, space_uid),
            type_field: (None, kind),
        }
        if content is None and kind == "spreadsheet":
            content = json.dumps(starter_workbook(name)).encode("utf-8")
        if content is not None:
            extension, media_type = ARTIFACT_UPLOADS[kind]
            parts["file"] = (f"{name}{extension}", content, media_type)
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/{}".format(
                    self.urls.spacer_url,  # type: ignore[attr-defined]
                    collection,
                ),
                method="POST",
                files=parts,
            )
            answer = response.json()
        except RuntimeError as e:
            return _refused(e)
        return {
            "success": bool(answer.get("success")),
            "message": answer.get("message"),
            "artifact": answer.get(answer_key),
        }


class SpaceArtifactsMixin:
    """The artifacts of a space, read, changed and deleted one at a time."""

    def _list_space_items_page(
        self, space_uid: str, limit: int = 200, cursor: str | None = None
    ) -> dict[str, Any]:
        """
        One page of the items of a space, the most recently changed first.

        One request: the spacer answers the page and ``next_cursor``, where
        the next page starts (``None`` after the last).

        Parameters
        ----------
        space_uid : str
            The space's uid.
        limit : int
            The most items in the page, 200 at most.
        cursor : str, optional
            The ``next_cursor`` of the page before; the first page without.

        Returns
        -------
        dict
            The platform response, carrying ``items`` and ``next_cursor``.
        """
        params: dict[str, Any] = {"limit": limit}
        if cursor:
            params["cursor"] = cursor
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/spaces/{}/items".format(
                    self.urls.spacer_url,  # type: ignore[attr-defined]
                    quote(space_uid, safe=""),
                ),
                method="GET",
                params=params,
            )
            return response.json()
        except RuntimeError as e:
            return _refused(e)

    def _get_space_item(self, uid: str) -> dict[str, Any]:
        """
        Read the record of one item of a space, of any type, without its content.

        Parameters
        ----------
        uid : str
            The item's uid.

        Returns
        -------
        dict
            The platform response, carrying the ``item`` on success.
        """
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/spaces/items/{}".format(
                    self.urls.spacer_url,  # type: ignore[attr-defined]
                    quote(uid, safe=""),
                ),
                method="GET",
            )
            return response.json()
        except RuntimeError as e:
            return _refused(e)

    def _get_artifact(self, kind: str, uid: str) -> dict[str, Any]:
        """
        Read an artifact with its raw content, by the route of its kind.

        Parameters
        ----------
        kind : str
            ``notebook``, ``document``, ``spreadsheet``, ``deck`` or ``board``.
        uid : str
            The artifact's uid.

        Returns
        -------
        dict
            ``success``, ``message`` and the ``artifact``, whose ``model_s``
            is its raw content as text.
        """
        collection, _, answer_key = ARTIFACT_KINDS[kind]
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/{}/{}".format(
                    self.urls.spacer_url,  # type: ignore[attr-defined]
                    collection,
                    quote(uid, safe=""),
                ),
                method="GET",
            )
            answer = response.json()
        except RuntimeError as e:
            return _refused(e)
        return {
            "success": bool(answer.get("success")),
            "message": answer.get("message"),
            "artifact": answer.get(answer_key),
        }

    def _update_artifact(
        self, kind: str, uid: str, name: str, description: str
    ) -> dict[str, Any]:
        """
        Set an artifact's name and description, both: the spacer sets the two.

        Parameters
        ----------
        kind : str
            ``notebook``, ``document``, ``spreadsheet``, ``deck`` or ``board``.
        uid : str
            The artifact's uid.
        name : str
            Its name.
        description : str
            Its description.

        Returns
        -------
        dict
            The platform response.
        """
        collection = ARTIFACT_KINDS[kind][0]
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/{}/{}".format(
                    self.urls.spacer_url,  # type: ignore[attr-defined]
                    collection,
                    quote(uid, safe=""),
                ),
                method="PUT",
                json={"name": name, "description": description},
            )
            return response.json()
        except RuntimeError as e:
            return _refused(e)

    def _update_artifact_content(
        self, kind: str, uid: str, content: bytes
    ) -> dict[str, Any]:
        """
        Replace an artifact's raw content.

        A deck's or a board's YAML specification is sent as it is; a notebook's nbformat,
        a document's Lexical state and a spreadsheet's workbook as JSON.

        Parameters
        ----------
        kind : str
            ``notebook``, ``document``, ``spreadsheet``, ``deck`` or ``board``.
        uid : str
            The artifact's uid.
        content : bytes
            The raw content, as ``_get_artifact`` answers it in ``model_s``.

        Returns
        -------
        dict
            The platform response.

        Raises
        ------
        ValueError
            When the content of a notebook, a document or a spreadsheet is not JSON.
        """
        collection = ARTIFACT_KINDS[kind][0]
        url = "{}/api/spacer/v1/{}/{}/model".format(
            self.urls.spacer_url,  # type: ignore[attr-defined]
            collection,
            quote(uid, safe=""),
        )
        sent: dict[str, Any]
        if ARTIFACT_UPLOADS[kind][1] == "application/yaml":
            sent = {
                "data": content,
                "headers": {
                    "Accept": "application/json",
                    "Content-Type": ARTIFACT_UPLOADS[kind][1],
                },
            }
        else:
            try:
                parsed = json.loads(content.decode("utf-8"))
            except (UnicodeDecodeError, ValueError) as error:
                raise ValueError(f"The content of a {kind} is JSON: {error}") from error
            if kind == "notebook":
                sent = {"json": {"nbformat": parsed}}
            elif kind == "document":
                # Kept as the JSON text it is, as the web application sends it.
                sent = {"json": {"model": content.decode("utf-8")}}
            else:
                sent = {"json": {"model": parsed}}
        try:
            response = self._fetch(url, method="PUT", **sent)  # type: ignore
            return response.json()
        except RuntimeError as e:
            return _refused(e)

    def _delete_space_item(self, uid: str) -> dict[str, Any]:
        """
        Delete an item of a space, of any type.

        Parameters
        ----------
        uid : str
            The item's uid.

        Returns
        -------
        dict
            The platform response.
        """
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/spaces/items/{}".format(
                    self.urls.spacer_url,  # type: ignore[attr-defined]
                    quote(uid, safe=""),
                ),
                method="DELETE",
            )
            return response.json()
        except RuntimeError as e:
            return _refused(e)


class NotebookVersionsMixin:
    """The spacer's notebook versions: kept moments, each naming its actor."""

    def _list_notebook_versions(self, notebook_uid: str) -> dict[str, Any]:
        """The notebook's versions, newest first, as the spacer answers them."""
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/notebooks/{}/versions".format(
                    self.urls.spacer_url,  # type: ignore[attr-defined]
                    notebook_uid,
                ),
                method="GET",
            )
            return response.json()
        except RuntimeError as e:
            return {"success": False, "message": str(e)}

    def _snapshot_notebook(
        self, notebook_uid: str, message: str = ""
    ) -> dict[str, Any]:
        """Keep the notebook as it is now, with a message for the listing."""
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/notebooks/{}/versions".format(
                    self.urls.spacer_url,  # type: ignore[attr-defined]
                    notebook_uid,
                ),
                method="POST",
                json={"message": message or ""},
            )
            return response.json()
        except RuntimeError as e:
            return {"success": False, "message": str(e)}

    def _restore_notebook_version(
        self, notebook_uid: str, version_uid: str
    ) -> dict[str, Any]:
        """Make a kept version current; the spacer keeps what it replaces."""
        try:
            response = self._fetch(  # type: ignore
                "{}/api/spacer/v1/notebooks/{}/versions/{}/restore".format(
                    self.urls.spacer_url,  # type: ignore[attr-defined]
                    notebook_uid,
                    version_uid,
                ),
                method="POST",
            )
            return response.json()
        except RuntimeError as e:
            return {"success": False, "message": str(e)}


class SpacesMixin(SpacesListMixin, SpaceArtifactsMixin, NotebookVersionsMixin):
    """Mixin bringing together the space operations."""
