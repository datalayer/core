# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

from typing import Any
from urllib.parse import quote


class WhoamiAppMixin:
    """Mixin for Who Am I application."""

    def _get_profile(self) -> dict[str, Any]:
        """
        Get user profile information.

        Returns
        -------
        dict[str, Any]
            Dictionary containing user profile information.
        """
        try:
            response = self._fetch(  # type: ignore
                "{}/api/iam/v1/whoami".format(self.urls.iam_url),  # type: ignore
            )
            return response.json()
        except RuntimeError as e:
            return {"success": False, "message": str(e)}

    def _get_memberships(self) -> dict[str, Any]:
        """
        Get the teams and organizations the caller is a member of.

        Returns
        -------
        dict[str, Any]
            The platform response, carrying the ``memberships`` on success.
        """
        try:
            response = self._fetch(  # type: ignore
                "{}/api/iam/v1/memberships".format(self.urls.iam_url),  # type: ignore
            )
            return response.json()
        except RuntimeError as e:
            return {"success": False, "message": str(e)}

    def _get_public_profile(self, handle: str) -> dict[str, Any]:
        """
        Get the public profile of a person by their handle.

        Parameters
        ----------
        handle : str
            The person's handle.

        Returns
        -------
        dict[str, Any]
            The platform response, carrying the ``profile`` when there is one.
        """
        try:
            response = self._fetch(  # type: ignore
                "{}/api/iam/v1/users/public/{}".format(
                    self.urls.iam_url,  # type: ignore
                    quote(handle, safe=""),
                ),
            )
            return response.json()
        except RuntimeError as e:
            return {"success": False, "message": str(e)}
