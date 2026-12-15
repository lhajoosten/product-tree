"""Import Linter contract for the open-ended set of capabilities."""

from grimp import ImportGraph
from importlinter import Contract, ContractCheck, output

MODULES = "app.modules"


class CapabilityBoundaries(Contract):
    """Only public.py is available to other capabilities by default."""

    def check(self, graph: ImportGraph, verbose: bool) -> ContractCheck:
        """Check package ownership even for new and nested implementation files."""
        violations: list[str] = []
        if MODULES in graph.modules:
            for source, target in sorted(graph.nominate_cycle_breakers(MODULES)):
                violations.append(f"cycle between capabilities via {source} -> {target}")

            for owner in graph.find_children(MODULES):
                private = graph.find_descendants(owner) | {owner}
                private.discard(f"{owner}.public")
                for target in private:
                    for source in graph.find_modules_that_directly_import(target):
                        if source != owner and not source.startswith(f"{owner}."):
                            violations.append(f"private import {source} -> {target}")

        return ContractCheck(kept=not violations, metadata={"violations": sorted(violations)})

    def render_broken_contract(self, check: ContractCheck) -> None:
        """Identify the dependency that crosses a boundary."""
        for violation in check.metadata["violations"]:
            output.print_error(violation)
