#!/usr/bin/env bash
# Sandbox helper: make sure the local PostgreSQL 16 cluster is running.
pg_lsclusters | grep -q online || { pg_ctlcluster 16 main start; sleep 3; }
pg_lsclusters
