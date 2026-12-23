"""Install the user's local WeChat Pay bridge as a login LaunchAgent."""
import argparse
import os
from pathlib import Path
import plistlib
import subprocess
import sys
from bridge import STATE

LABEL = "org.personalcouncil.wechat-pay"


def launch_python(executable: Path) -> Path:
    # Preserve virtualenv links, and avoid pinning a Homebrew patch release.
    for parent in executable.parents:
        if parent.parent.name != "Cellar" or not parent.name.startswith("python@"):
            continue
        version = parent.name.removeprefix("python@")
        stable = parent.parent.parent / "opt" / parent.name / "bin" / ("python" + version)
        if stable.is_file() and stable.samefile(executable):
            return stable
    return executable


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--endpoint", required=True)
    parser.add_argument("--wechat-project", type=Path, required=True)
    args = parser.parse_args()
    bridge = Path(__file__).resolve().with_name("bridge.py")
    agent = Path.home() / "Library/LaunchAgents" / (LABEL + ".plist")
    agent.parent.mkdir(parents=True, exist_ok=True)
    STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
    STATE.chmod(0o700)
    log_path = STATE / "bridge.log"
    fd = os.open(log_path, os.O_CREAT | os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW, 0o600)
    try:
        os.fchmod(fd, 0o600)
    finally:
        os.close(fd)
    target = f"gui/{os.getuid()}"
    launchctl = "/bin/launchctl"
    subprocess.run([launchctl, "bootout", f"{target}/{LABEL}"], capture_output=True)
    config = {
        "Label": LABEL,
        "ProgramArguments": [
            str(launch_python(Path(sys.executable))), str(bridge),
            "--endpoint", args.endpoint, "--wechat-project", str(args.wechat_project.resolve()),
        ],
        "EnvironmentVariables": {"PYTHONDONTWRITEBYTECODE": "1"},
        "ProcessType": "Background",
        "RunAtLoad": True,
        "KeepAlive": {"SuccessfulExit": False},
        "StandardOutPath": str(log_path),
        "StandardErrorPath": str(log_path),
    }
    if wechat_state := os.environ.get("WECHAT_CLI_STATE"):
        config["EnvironmentVariables"]["WECHAT_CLI_STATE"] = str(Path(wechat_state).expanduser().resolve())
    agent.write_bytes(plistlib.dumps(config))
    subprocess.run([launchctl, "bootstrap", target, str(agent)], check=True)
    print("微信支付记账入口：http://127.0.0.1:18766/")


if __name__ == "__main__":
    main()
