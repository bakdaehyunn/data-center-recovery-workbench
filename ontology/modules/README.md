# Authoritative Ontology Modules

This directory contains the active versioned OWL/RDFS domain contract loaded by
the semantic service. The active runtime uses the `urn:dcai:ontology:` vocabulary.

Active modules:

- `core.ttl`
- `infrastructure.ttl`
- `topology.ttl`
- `workflow.ttl`
- `impact.ttl`
- `evidence.ttl`
- `provenance.ttl`
- `ai-interaction.ttl`
- `operations.ttl`
- `state-vocabulary.ttl`

`state-vocabulary.ttl` is the authority for finite controlled vocabularies and
cross-category separation. Runtime validation loads schemas only from this
directory and executable SHACL constraints from the repository-level `shapes/`
directory.
