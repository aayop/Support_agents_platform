"""Règles métier des tickets : statuts, transitions autorisées, SLA (cahier des charges 5.7)."""
from datetime import timedelta
from enum import Enum


class TicketStatus(str, Enum):
    OPEN = "open"
    IN_PROGRESS = "in_progress"
    PENDING_CUSTOMER = "pending_customer"
    PENDING_INTERNAL = "pending_internal"
    RESOLVED = "resolved"
    CLOSED = "closed"


class Priority(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    CRITICAL = "critical"


ACTIVE_STATUSES = (
    TicketStatus.OPEN,
    TicketStatus.IN_PROGRESS,
    TicketStatus.PENDING_CUSTOMER,
    TicketStatus.PENDING_INTERNAL,
)

S = TicketStatus
# état courant -> {état cible: types d'acteurs autorisés}
TRANSITIONS: dict[TicketStatus, dict[TicketStatus, set[str]]] = {
    S.OPEN: {S.IN_PROGRESS: {"agent"}, S.PENDING_INTERNAL: {"agent"}, S.CLOSED: {"admin"}},
    S.IN_PROGRESS: {S.PENDING_CUSTOMER: {"agent"}, S.PENDING_INTERNAL: {"agent"}, S.RESOLVED: {"agent"}},
    S.PENDING_CUSTOMER: {S.IN_PROGRESS: {"agent", "system"}, S.RESOLVED: {"agent"}, S.CLOSED: {"admin", "system"}},
    S.PENDING_INTERNAL: {S.IN_PROGRESS: {"agent"}, S.RESOLVED: {"agent"}},
    S.RESOLVED: {S.CLOSED: {"agent", "customer", "system"}, S.IN_PROGRESS: {"agent", "customer"}},
    S.CLOSED: {S.IN_PROGRESS: {"agent", "customer"}},
}

REOPEN_WINDOW_DAYS = 7
AUTO_CLOSE_RESOLVED_DAYS = 3
AUTO_CLOSE_PENDING_CUSTOMER_DAYS = 10
AT_RISK_RATIO = 0.8

# priorité -> (première réponse, résolution) en minutes. Calendrier continu : les heures ouvrées sont reportées (D6).
SLA_MINUTES: dict[Priority, tuple[int, int]] = {
    Priority.CRITICAL: (15, 4 * 60),
    Priority.HIGH: (60, 8 * 60),
    Priority.MEDIUM: (4 * 60, 24 * 60),
    Priority.LOW: (8 * 60, 72 * 60),
}


def actor_kinds(role_name: str | None) -> set[str]:
    """Types d'acteurs correspondant à un rôle. Un admin peut tout ce que peut un agent."""
    return {
        "customer": {"customer"},
        "support_agent": {"agent"},
        "admin": {"agent", "admin"},
        None: {"system"},
    }[role_name]


def can_transition(current: TicketStatus, target: TicketStatus, kinds: set[str]) -> bool:
    return bool(TRANSITIONS.get(current, {}).get(target, set()) & kinds)


def sla_deadlines(created_at, priority: Priority):
    first, resolution = SLA_MINUTES[priority]
    return created_at + timedelta(minutes=first), created_at + timedelta(minutes=resolution)
