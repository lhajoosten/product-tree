"""Import Linter contract for the open-ended set of capabilities."""

from grimp import ImportGraph
from importlinter import Contract, ContractCheck, output

MODULES = "app.modules"

# Only these entry points and legacy HTTP adapters may bypass identity.public.
_IDENTITY_IMPORTS = {
    "app.main": {"config", "dependencies", "http_errors", "routers"},
    "app.migrations.env": {"config", "entities"},
    "app.identity.operator": {"operator"},
    "app.api.routes.workspaces": {"dependencies", "http_errors", "schemas"},
    "app.api.routes.products": {"dependencies"},
    "app.api.routes.tree": {"dependencies"},
    "app.api.product_errors": {"http_errors"},
    "app.schemas.workspaces": {"schemas"},
}


def _allowed(source: str, target: str) -> bool:
    owner, _, module = target.rpartition(".")
    return owner == "app.modules.identity" and module in _IDENTITY_IMPORTS.get(source, set())


def _boundary_violations(graph: ImportGraph, owner: str) -> list[str]:
    violations: list[str] = []
    public = f"{owner}.public"
    if owner != "app.modules.identity" and public in graph.modules:
        for source in graph.find_modules_that_directly_import(public):
            if source == "app.modules.identity" or source.startswith("app.modules.identity."):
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
