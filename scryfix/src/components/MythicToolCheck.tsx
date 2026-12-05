import { useState } from 'react'
import type { ScryfallCard } from '../lib/scryfall'

interface MythicToolCheckProps {
  card: ScryfallCard
}

// Mythic Tools' public card search (the site is mythic.tools, with an s); `q` is the search text.
function mythicToolSearchUrl(card: ScryfallCard): string {
  return `https://mythic.tools/cards/search?q=${encodeURIComponent(card.name)}`
}

// Phase 3 item 6: lets the user check whether the issue is already fixed on Mythic Tools before reporting it.
function MythicToolCheck({ card }: MythicToolCheckProps) {
  const [checked, setChecked] = useState(false)

  return (
    <div className="mythic-tool-check">
      <label>
        <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />
        Also search this card on Mythic Tools
      </label>
      {checked && (
        <p>
          <a href={mythicToolSearchUrl(card)} target="_blank" rel="noreferrer">
            Search {card.name} on Mythic Tools
          </a>
        </p>
      )}
    </div>
  )
}

export default MythicToolCheck
