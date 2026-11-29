## Summary
Describe the WorkSphere change and which assessment(s) it addresses.

## Engineering Checklist
- [ ] All inputs validated server-side with Zod/Pydantic
- [ ] Multi-tenant isolation verified (`organization_id` enforced on queries)
- [ ] Optimistic locking / idempotency preserved where applicable
- [ ] Unit/integration tests added and passing locally
- [ ] No secrets or `.env` files committed
