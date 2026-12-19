"""Import Linter contract for the open-ended set of capabilities."""

from grimp import ImportGraph
from importlinter import Contract, ContractCheck, output

MODULES = "app.modules"

# Exact imports for application assembly, metadata, and HTTP adapters.
_ALLOWED_IMPORTS = {
    "app.main": {
        "accounts.routers",
        "agents.routers",
        "authn.config",
        "authn.dependencies",
        "authn.routers",
        "products.routers",
        "products.tree.routers",
        "workspaces.enrollment",
        "workspaces.events",
        "workspaces.routers",
    },
    "app.migrations.env": {"authn.config"},
    "app.migrations.metadata": {
        "identity.entities",
        "authn.entities",
        "workspaces.entities",
        "products.entities",
        "products.tree.entities",
    },
    "app.operator": {"authn.operator", "workspaces.entities"},
    "app.modules.agents.routers": {"authn.dependencies", "products.tree.dependencies"},
    "app.modules.accounts.routers": {"authn.dependencies"},
    "app.modules.accounts.schemas": {"authn.schemas"},
    "app.modules.workspaces.dependencies": {"authn.dependencies"},
    "app.modules.workspaces.routers": {
        "authn.dependencies",
        "authn.schemas",
    },
    "app.modules.workspaces.schemas": {"authn.schemas"},
    "app.modules.products.routers": {"authn.dependencies"},
    "app.modules.products.dependencies": {"workspaces.dependencies"},
    "app.modules.products.tree.routers": {"authn.dependencies"},
    "app.modules.products.tree.dependencies": {"workspaces.dependencies"},
}


# New capabilities can use public interfaces. Existing ones cannot depend
# back on new consumers, even if the resulting graph would still be acyclic.
_PROVIDERS: dict[str, set[str]] = {
    "authz": set(),
    "identity": set(),
    "authn": {"identity", "authz"},
    "accounts": {"identity", "authn"},
    "workspaces": {"identity", "authn", "authz"},
    "products": {"identity", "authz", "workspaces"},
    "products.tree": {"authz", "workspaces", "products"},
}


def _owner(module: str) -> str | None:
    if not module.startswith(f"{MODULES}."):
        return None
    path = module.removeprefix(f"{MODULES}.")
    if path == "products.tree" or path.startswith("products.tree."):
        return "products.tree"
    return path.partition(".")[0]


def _boundary_violations(graph: ImportGraph) -> list[str]:
    violations: list[str] = []
    unused = {(source, path) for source, paths in _ALLOWED_IMPORTS.items() for path in paths}
    for target in graph.find_descendants(MODULES):
        owner = _owner(target)
        path = target.removeprefix(f"{MODULES}.")
        for source in graph.find_modules_that_directly_import(target):
            consumer = _owner(source)
            if consumer == owner:
                continue
            if (source, path) in unused:
                unused.remove((source, path))
                continue
            if path != f"{owner}.public" or owner == "products.tree":
                violations.append(f"private import {source} -> {target}")
            elif consumer is None or (consumer in _PROVIDERS and owner not in _PROVIDERS[consumer]):
                violations.append(f"reverse dependency {source} -> {target}")
    for source, path in unused:
        violations.append(f"unused grant {source} -> {MODULES}.{path}")
    return violations


class CapabilityBoundaries(Contract):
    """Only public.py is available to other capabilities by default."""

    def check(self, graph: ImportGraph, verbose: bool, **_kwargs: object) -> ContractCheck:
        """Check package ownership even for new and nested implementation files."""
        violations: list[str] = []
        if MODULES in graph.modules:
            for source, target in sorted(graph.nominate_cycle_breakers(MODULES)):
                violations.append(f"cycle between capabilities via {source} -> {target}")

            violations.extend(_boundary_violations(graph))

        return ContractCheck(kept=not violations, metadata={"violations": sorted(violations)})

    def render_broken_contract(self, check: ContractCheck) -> None:
        """Identify the dependency that crosses a boundary."""
        for violation in check.metadata["violations"]:
            output.print_error(violation)
