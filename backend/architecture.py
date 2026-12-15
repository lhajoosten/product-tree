"""Import Linter contract for the open-ended set of capabilities."""

from grimp import ImportGraph
from importlinter import Contract, ContractCheck, output

MODULES = "app.modules"

# Exact imports for application assembly, metadata, and HTTP adapters.
_ALLOWED_IMPORTS = {
    "app.main": {
        "identity.config",
        "identity.dependencies",
        "identity.http_errors",
        "identity.routers",
        "products.routers",
        "products.tree.routers",
        "products.tree.http_errors",
        "products.http_errors",
        "workspaces.enrollment",
        "workspaces.events",
        "workspaces.routers",
    },
    "app.migrations.env": {
        "identity.config",
        "identity.entities",
        "workspaces.entities",
        "products.entities",
        "products.tree.entities",
    },
    "app.identity.operator": {"identity.operator", "workspaces.entities"},
    "app.modules.workspaces.dependencies": {"identity.dependencies"},
    "app.modules.workspaces.routers": {
        "identity.dependencies",
        "identity.http_errors",
        "identity.schemas",
    },
    "app.modules.workspaces.schemas": {"identity.schemas"},
    "app.modules.products.routers": {"identity.dependencies", "workspaces.dependencies"},
    "app.modules.products.tree.routers": {"identity.dependencies", "workspaces.dependencies"},
    "app.modules.products.tree.http_errors": {"identity.http_errors"},
    "app.modules.products.http_errors": {"identity.http_errors"},
}


def _allowed(source: str, target: str) -> bool:
    return target.removeprefix(f"{MODULES}.") in _ALLOWED_IMPORTS.get(source, set())


def _boundary_violations(graph: ImportGraph, owner: str) -> list[str]:
    violations: list[str] = []
    public = f"{owner}.public"
    if public in graph.modules:
        for source in graph.find_modules_that_directly_import(public):
            consumer = ".".join(source.split(".")[:3])
            if consumer == owner:
                continue
            if consumer == "app.modules.identity" or (
                consumer == "app.modules.workspaces" and owner != "app.modules.identity"
            ):
                violations.append(f"reverse dependency {source} -> {public}")
    private = graph.find_descendants(owner) | {owner}
    private.discard(public)
    for target in private:
        for source in graph.find_modules_that_directly_import(target):
            if (
                source != owner
                and not source.startswith(f"{owner}.")
                and not _allowed(source, target)
            ):
                violations.append(f"private import {source} -> {target}")
    return violations


class CapabilityBoundaries(Contract):
    """Only public.py is available to other capabilities by default."""

    def check(self, graph: ImportGraph, verbose: bool) -> ContractCheck:
        """Check package ownership even for new and nested implementation files."""
        violations: list[str] = []
        if MODULES in graph.modules:
            for source, target in sorted(graph.nominate_cycle_breakers(MODULES)):
                violations.append(f"cycle between capabilities via {source} -> {target}")

            for owner in graph.find_children(MODULES):
                violations.extend(_boundary_violations(graph, owner))

        return ContractCheck(kept=not violations, metadata={"violations": sorted(violations)})

    def render_broken_contract(self, check: ContractCheck) -> None:
        """Identify the dependency that crosses a boundary."""
        for violation in check.metadata["violations"]:
            output.print_error(violation)
