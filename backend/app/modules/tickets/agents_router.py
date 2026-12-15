from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.auth.deps import require_roles
from app.modules.auth.models import SupportAgent, User
from app.modules.tickets.models import Ticket
from app.modules.tickets.rules import ACTIVE_STATUSES

router = APIRouter(prefix="/api/v1/support-agents", tags=["tickets"])


class AgentOut(BaseModel):
    id: str
    name: str            # l'adresse email : les agents n'ont pas encore de nom d'affichage
    department: str
    active_tickets: int
    max_load: int


@router.get("", response_model=list[AgentOut])
def list_agents(_: User = Depends(require_roles("support_agent", "admin")), db: Session = Depends(get_db)):
    """Agents actifs avec leur charge actuelle : alimente la liste d'attribution d'un ticket."""
    loads = dict(db.execute(select(Ticket.assigned_agent_id, func.count()).where(
        Ticket.assigned_agent_id.is_not(None), Ticket.status.in_([s.value for s in ACTIVE_STATUSES]))
        .group_by(Ticket.assigned_agent_id)).all())
    agents = db.scalars(select(SupportAgent)).all()
    return sorted(
        [AgentOut(id=str(a.id), name=a.user.email, department=a.department, active_tickets=loads.get(a.id, 0), max_load=a.max_load)
         for a in agents if a.user.is_active], key=lambda a: a.name)
