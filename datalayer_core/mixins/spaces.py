# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""Reading the spaces of a user, and the items they hold."""

from typing import Any


class SpacesListMixin:
    """Mixin for listing spaces in Datalayer."""

    def _list_spaces(self) -> dict[str, Any]:
        """
        List the spaces of the authenticated user.

        The items of each space come back nested in the response, so this one
        call answers both "which spaces" and "what is in them".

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
            cause = getattr(e.__cause__, "response", None)
            if cause is not None:
                try:
                    message = cause.json().get("message")
                except ValueError:
                    message = None
                if message:
                    return {"success": False, "message": message}
            return {"success": False, "message": str(e)}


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


class SpacesMixin(SpacesListMixin, NotebookVersionsMixin):
    """Mixin bringing together the space operations."""
