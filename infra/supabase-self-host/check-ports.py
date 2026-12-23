"""Fail closed if any service publishes a port outside IPv4 loopback."""
import json
import sys

EXPECTED = {("api-gw", 8000), ("supavisor", 5432), ("supavisor", 6543)}
def validate(config):
    actual = set()
    for name, service in config.get("services", {}).items():
        if service.get("network_mode") == "host":
            raise ValueError("Host networking forbidden")
        for port in service.get("ports", []):
            if not isinstance(port, dict) or port.get("host_ip") != "127.0.0.1":
                raise ValueError("Non-loopback port mapping")
            target = int(port["target"])
            if str(port.get("published")) != str(target):
                raise ValueError("Unexpected published port")
            actual.add((name, target))
    if actual != EXPECTED:
        raise ValueError("Unexpected port mapping set")
if __name__ == "__main__":
    try:
        validate(json.load(sys.stdin))
    except (ValueError, TypeError, KeyError):
        sys.exit("Unsafe or unexpected Compose port configuration")
    print("Loopback-only port bindings verified")
