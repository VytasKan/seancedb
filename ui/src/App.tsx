import { useAppApi } from '@kirocrew/app-sdk'
import { PageHeader, Card, CardTitle } from '@kirocrew/app-sdk/ui'

// Entry point for the SéanceDB Kiro Crew app page.
// Pages will be registered here as specs are implemented:
//   Lobby     (01-board-management)  → ui/src/pages/Lobby.tsx
//   BoardView (02-real-time-posting) → ui/src/pages/BoardView.tsx

export default function SeanceDB() {
  const api = useAppApi()
  void api // used by child pages via prop-drilling or context

  return (
    <>
      <PageHeader
        title="SéanceDB"
        subtitle="The spirits are listening…"
      />
      <div className="px-6 pb-8 overflow-y-auto flex-1 min-h-0">
        <Card>
          <CardTitle>Welcome to the Séance</CardTitle>
          <p className="text-sm text-muted">
            Board management and real-time posting are coming soon.
          </p>
        </Card>
      </div>
    </>
  )
}
