# QismatDraw Security Specification (Phase 0: Payload-First TDD)

## 1. Data Invariants
1. **Identity Integrity**: Every user-created ticket, payment, limit counter, and user profile MUST bind `userId`/`uid` to `request.auth.uid` with `request.auth.token.email_verified == true`.
2. **No Self-Privilege Escalation & Sole Main Admin**: Users creating `/users/{uid}` MUST set `role == 'user'`. Only the verified main administrator (`qismatdraw@gmail.com`) holds admin privileges; `/admins/{uid}` creation/updates are disabled (`if false`).
3. **No Self-Payment Verification**: Users can only create `/payments/{id}` with `status == 'pending'`. Only `isAdmin()` can transition payment status to `'verified'` or `'rejected'`.
4. **No Confirmed Tickets Without Verified Payment**: Users can only create `/tickets/{id}` with `status == 'pending'`. Transitioning a ticket to `'confirmed'` or `'won'` is strictly restricted to `isAdmin()`.
5. **No Overselling / Duplicate Ticket Numbers**: Every ticket allocation atomically writes a `/ticketLocks/{prizeId}_{seq}` document (never overwritable) and enforces `soldTickets + pendingTickets <= totalTickets` plus `userPrizeLimits.ticketCount <= maxTicketsPerUser`.
6. **Immutable Completed Draw Results**: Once `/draws/{drawId}` is created with `status == 'completed'`, neither users nor admins can modify `winningTicketNumber`, `winningTicketId`, `winnerUserId`, `winnerDisplayName`, `executedAt`, `auditDigest`, `serverSeedHash`, or `eligiblePoolSha256`, and `delete` is unconditionally denied (`if false`).
7. **PII Isolation**: `/users/{uid}` and `/payments/{id}` are strictly readable only by `isOwner` or `isAdmin()`. Public `/tickets` and `/draws` never store email, phone, or physical address.
8. **Strict Server Timestamps & Bounded Strings**: All `createdAt`/`updatedAt` fields require `request.time`, all strings enforce `.size()` limits matching `firebase-blueprint.json`, and all IDs match `^[a-zA-Z0-9_\-]+$`.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Self-Admin Escalation**: User creates `/users/{uid}` with `{ role: "admin" }`.
2. **Payment Self-Verification**: User creates `/payments/{id}` with `{ status: "verified" }` or updates their pending payment to `status: "verified"`.
3. **Confirmed Ticket Forgery**: Non-admin user creates `/tickets/{id}` with `{ status: "confirmed" }` or updates pending ticket to `"confirmed"`.
4. **Shadow Ghost Field Injection**: User creates `/payments/{id}` adding an unexpected field `{ isBypassed: true }`.
5. **Identity Spoofing on Purchase**: Authenticated User A creates `/tickets/{id}` with `{ userId: "userB_uid" }`.
6. **Ticket Oversell Bypass**: User updates `/prizes/{id}` attempting to set `soldTickets > totalTickets` or `pendingTickets < 0`.
7. **Per-User Limit Bypass**: User sets `/userPrizeLimits/{uid}_{prizeId}` with `ticketCount` exceeding `prize.maxTicketsPerUser`.
8. **Admin Tampering with Completed Draw**: Admin attempts to update `winningTicketNumber` or `winnerUserId` on an existing `/draws/{drawId}` document.
9. **Completed Draw Deletion**: Admin attempts to `delete` `/draws/{drawId}`.
10. **PII Scraping**: User A attempts `get` or `list` on `/users/{userB_uid}` or `/payments` belonging to User B.
11. **Unverified Email Spoofing**: Account with `email_verified: false` attempts to write to `/tickets` or `/users`.
12. **Resource Exhaustion / ID Poisoning**: Attacker writes document ID > 128 chars or containing `../` path traversal, or `description` exceeding 2000 chars.
