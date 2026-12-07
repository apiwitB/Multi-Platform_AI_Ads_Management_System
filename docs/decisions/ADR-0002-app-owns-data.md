# ADR-0002: This app owns the data; SmartBoss is only the decision channel

**Status:** Accepted, 7 Dec 2569

## Context
In the n8n version, SmartBoss stored the data (ingest/report) and the proposal status (claim/result). Every change needed both teams, and KPI logic lived in SmartBoss.

## Decision
This app stores the ad data, KPIs, proposals and their status, audit records and measurements. SmartBoss only shows cards, lets people decide, and sends the decision and chat messages back.

## Consequences
- **Good:** one source of truth, faster development, and multi-tenant readiness.
- **Costs:** we must agree a new contract with SmartBoss (07), move the KPI/rule engine into this app, and decide whether the SmartBoss ads dashboard should read from this app instead.
