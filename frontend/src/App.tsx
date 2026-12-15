import { Route, Routes } from "react-router-dom";
import { GuestOnly, RequireAuth, RequireRole, RoleHome } from "./auth/guards";
import { AppShell } from "./components/AppShell";
import { MyTicketsPage, TicketQueuePage } from "./pages/placeholders";
import { EscalationsPage } from "./pages/desk/EscalationsPage";
import { ChatPage } from "./pages/chat/ChatPage";
import { KnowledgePage } from "./pages/knowledge/KnowledgePage";
import { LoginPage } from "./pages/LoginPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { RegisterPage } from "./pages/RegisterPage";

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<GuestOnly><LoginPage /></GuestOnly>} />
      <Route path="/register" element={<GuestOnly><RegisterPage /></GuestOnly>} />

      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route index element={<RoleHome />} />

          <Route element={<RequireRole roles={["customer"]} />}>
            <Route path="chat/:conversationId?" element={<ChatPage />} />
            <Route path="tickets" element={<MyTicketsPage />} />
          </Route>

          <Route element={<RequireRole roles={["support_agent", "admin"]} />}>
            <Route path="desk/tickets" element={<TicketQueuePage />} />
            <Route path="desk/escalations" element={<EscalationsPage />}>
              <Route path=":conversationId" element={<EscalationsPage />} />
            </Route>
          </Route>

          <Route element={<RequireRole roles={["admin"]} />}>
            <Route path="admin/knowledge" element={<KnowledgePage />} />
          </Route>

          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
    </Routes>
  );
}
