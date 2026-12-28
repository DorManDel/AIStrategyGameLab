"""What a long run tells the outside world: a status file, a history file and, optionally, the desktop pet.

runs/<name>/status.json     the latest state, replaced at every update (for dashboards and agents)
runs/<name>/history.jsonl   one line per validation, never rewritten (for learning curves)

Clawd on Desk (github.com/rullerzhou-afk/clawd-on-desk) shows the state as an animation when CLAWD_AGENT_ID is set.
A missing or closed pet never affects the training.
"""
from __future__ import annotations

import json
import os
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

# run state -> (pet state, pet event), from Clawd's docs/guides/custom-agent-http.md
PET = {"training": ("working", "PreToolUse"), "evaluating": ("thinking", "UserPromptSubmit"),
       "done": ("attention", "Stop"), "stopped": ("attention", "Stop"), "failed": ("error", "PostToolUseFailure")}


class RunStatus:
    def __init__(self, folder: Path, name: str, **fixed):
        self.folder, self.name = folder, name
        self.data = {"schema": 1, "run": name, "pid": os.getpid(), **fixed}

    # region files
    def update(self, state: str, **values) -> None:
        """Replace status.json in one move, so a reader never sees half a file."""
        self.data.update(state=state, updatedAt=datetime.now(timezone.utc).isoformat(timespec="seconds"), **values)
        tmp = self.folder / "status.json.tmp"
        tmp.write_text(json.dumps(self.data, indent=1), encoding="utf-8")
        try:
            tmp.replace(self.folder / "status.json")
        except PermissionError:                   # Windows: another program is reading it; the next update will do
            pass
        self._tell_pet(state)

    def log_eval(self, **row) -> None:
        with open(self.folder / "history.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps(row) + "\n")
    # endregion

    # region desktop pet
    def _tell_pet(self, state: str) -> None:
        agent = os.environ.get("CLAWD_AGENT_ID")
        if not agent:
            return
        try:
            rt = json.loads((Path.home() / ".clawd" / "runtime.json").read_text(encoding="utf-8"))
            if rt.get("app") != "clawd-on-desk":
                return
            pet, event = PET[state]
            body = {"agent_id": agent, "session_id": self.name, "session_title": f"DQN {self.name}",
                    "state": pet, "event": event}
            req = urllib.request.Request(f"http://127.0.0.1:{int(rt['port'])}/state", json.dumps(body).encode(),
                                         {"Content-Type": "application/json"})
            urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=1).close()
        except (OSError, ValueError, KeyError):
            pass
    # endregion
