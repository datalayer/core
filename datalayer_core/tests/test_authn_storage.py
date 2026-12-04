# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.
"""Tests for token storage backends."""

import os
import tempfile
from pathlib import Path
from typing import Dict, Optional, Tuple

import pytest
from keyring.backend import KeyringBackend
from keyring.errors import PasswordDeleteError

from datalayer_core.authn.storage import (
    EnvironmentStorage,
    FileStorage,
    KeyringStorage,
    TokenStorageError,
    get_default_storage,
)


class MemoryKeyring(KeyringBackend):
    """A keyring in memory: the tests never touch the person's own keyring
    (a test once saved and then deleted the real sign-in's entry)."""

    priority = 1  # type: ignore[assignment]

    def __init__(self) -> None:
        super().__init__()
        self.entries: Dict[Tuple[str, str], str] = {}
        self.fail_set = False
        self.drop_set = False

    def get_password(self, service: str, username: str) -> Optional[str]:
        return self.entries.get((service, username))

    def set_password(self, service: str, username: str, password: str) -> None:
        if self.fail_set:
            raise RuntimeError("the keyring is locked")
        if not self.drop_set:
            self.entries[(service, username)] = password

    def delete_password(self, service: str, username: str) -> None:
        if (service, username) not in self.entries:
            raise PasswordDeleteError("not found")
        del self.entries[(service, username)]


@pytest.fixture
def memory_keyring(monkeypatch: pytest.MonkeyPatch) -> MemoryKeyring:
    import keyring

    backend = MemoryKeyring()
    monkeypatch.setattr(keyring, "get_keyring", lambda: backend)
    monkeypatch.setattr(keyring, "get_password", backend.get_password)
    monkeypatch.setattr(keyring, "set_password", backend.set_password)
    monkeypatch.setattr(keyring, "delete_password", backend.delete_password)
    return backend


class TestEnvironmentStorage:
    """Tests for EnvironmentStorage."""

    def test_is_available(self) -> None:
        """Test storage is always available."""
        storage = EnvironmentStorage()
        assert storage.is_available()

    def test_set_and_get(self) -> None:
        """Test setting and getting values."""
        storage = EnvironmentStorage(prefix="TEST_")
        storage.set("token", "test-value")
        assert storage.get("token") == "test-value"

        # Cleanup
        storage.delete("token")

    def test_delete(self) -> None:
        """Test deleting values."""
        storage = EnvironmentStorage(prefix="TEST_")
        storage.set("token", "test-value")
        storage.delete("token")
        assert storage.get("token") is None

    def test_get_token_from_api_key(self) -> None:
        """Test getting token from DATALAYER_API_KEY."""
        os.environ["DATALAYER_API_KEY"] = "api-key-token"
        storage = EnvironmentStorage()

        try:
            assert storage.get_token() == "api-key-token"
        finally:
            os.environ.pop("DATALAYER_API_KEY", None)

    def test_clear(self) -> None:
        """Test clearing token."""
        storage = EnvironmentStorage(prefix="TEST_")
        storage.set_token("test-token")
        storage.clear()
        assert storage.get_token() is None


class TestFileStorage:
    """Tests for FileStorage."""

    def test_is_available(self) -> None:
        """Test storage is always available."""
        with tempfile.TemporaryDirectory() as tmpdir:
            storage = FileStorage(config_dir=Path(tmpdir))
            assert storage.is_available()

    def test_set_and_get(self) -> None:
        """Test setting and getting values."""
        with tempfile.TemporaryDirectory() as tmpdir:
            storage = FileStorage(config_dir=Path(tmpdir))
            storage.set("token", "test-value")
            assert storage.get("token") == "test-value"

    def test_delete(self) -> None:
        """Test deleting values."""
        with tempfile.TemporaryDirectory() as tmpdir:
            storage = FileStorage(config_dir=Path(tmpdir))
            storage.set("token", "test-value")
            storage.delete("token")
            assert storage.get("token") is None

    def test_clear(self) -> None:
        """Test clearing all data."""
        with tempfile.TemporaryDirectory() as tmpdir:
            storage = FileStorage(config_dir=Path(tmpdir))
            storage.set_token("test-token")
            storage.set("other-key", "other-value")
            storage.clear()

            # File should be deleted
            assert not storage.config_file.exists()

    def test_token_methods(self) -> None:
        """Test token-specific methods."""
        with tempfile.TemporaryDirectory() as tmpdir:
            storage = FileStorage(config_dir=Path(tmpdir))

            # Set token
            storage.set_token("my-token")
            assert storage.get_token() == "my-token"

            # Delete token
            storage.delete_token()
            assert storage.get_token() is None

    def test_file_permissions(self) -> None:
        """Test that config file has secure permissions."""
        with tempfile.TemporaryDirectory() as tmpdir:
            storage = FileStorage(config_dir=Path(tmpdir))
            storage.set_token("test-token")

            # Check file exists and has 600 permissions
            assert storage.config_file.exists()
            stat = storage.config_file.stat()
            # Permissions should be 0o600 (user read/write only)
            assert stat.st_mode & 0o777 == 0o600


class TestKeyringStorage:
    """Tests for KeyringStorage, on a keyring in memory."""

    def test_set_get_and_where(self, memory_keyring: MemoryKeyring) -> None:
        storage = KeyringStorage("https://iam.test")
        assert storage.is_available()
        storage.set_token("a-key")
        assert storage.get_token() == "a-key"
        assert memory_keyring.entries == {("https://iam.test", "access_token"): "a-key"}
        assert storage.location == "the system keyring (https://iam.test)"

    def test_a_failed_save_raises(self, memory_keyring: MemoryKeyring) -> None:
        memory_keyring.fail_set = True
        with pytest.raises(TokenStorageError, match="Could not save"):
            KeyringStorage("https://iam.test").set_token("a-key")

    def test_a_save_that_does_not_read_back_raises(
        self, memory_keyring: MemoryKeyring
    ) -> None:
        memory_keyring.drop_set = True
        with pytest.raises(TokenStorageError, match="does not read back"):
            KeyringStorage("https://iam.test").set_token("a-key")

    def test_deleting_nothing_is_not_an_error(
        self, memory_keyring: MemoryKeyring
    ) -> None:
        KeyringStorage("https://iam.test").delete_token()

    def test_no_backend_is_not_available_and_a_save_raises(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        import keyring
        from keyring.backends import fail

        monkeypatch.setattr(keyring, "get_keyring", lambda: fail.Keyring())
        storage = KeyringStorage("https://iam.test")
        assert not storage.is_available()
        with pytest.raises(TokenStorageError):
            storage.set_token("a-key")


def test_a_failed_file_save_raises(tmp_path: Path) -> None:
    blocker = tmp_path / "not-a-dir"
    blocker.write_text("")
    with pytest.raises(TokenStorageError, match="Could not save"):
        FileStorage(config_dir=blocker).set_token("a-key")


class TestGetDefaultStorage:
    """Tests for get_default_storage function."""

    def test_returns_the_keyring(self, memory_keyring: MemoryKeyring) -> None:
        storage = get_default_storage()
        assert isinstance(storage, KeyringStorage)
        storage.set_token("test-token")
        assert storage.get_token() == "test-token"
        storage.clear()
        assert memory_keyring.entries == {}
