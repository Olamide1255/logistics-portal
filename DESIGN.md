# LogiFlow interface direction

## Product character
LogiFlow is an operational control room for freight forwarders and clearing teams. The interface should feel calm, precise, dependable and information-dense without becoming cramped. Prioritize task completion, status clarity and readable operational data over decoration.

## Visual principles
- Use the existing neutral slate foundation and indigo as a restrained action color. Reserve semantic colors for status and risk.
- Build hierarchy with typography, spacing, alignment and clear section grouping; avoid decorative gradients, glowing surfaces, oversized empty hero sections and repeated rounded-card grids.
- Keep labels concise and operational. Use consistent Lucide iconography; do not use emoji as interface icons.
- Prefer compact, consistent control heights and clear focus states.
- Use motion only to clarify state changes. Respect reduced-motion preferences.
- Preserve existing product workflows, role permissions and data visibility rules.

## Responsive contract
- The viewport must be device-width at initial scale 1. Never require users to zoom out to reach content.
- Support 320px mobile through wide desktop layouts without horizontal page overflow.
- On narrow screens, stack multi-column content, allow controls to wrap, keep navigation reachable, and keep dense tables within a local horizontal-scroll region rather than widening the page.
- Inputs must remain at least 16px on mobile to avoid automatic focus zoom in iOS Safari.
- Respect safe-area insets and dynamic viewport height on mobile.
- Do not disable user pinch zoom; accessibility zoom must remain available.

## Quality gate
Before shipping a UI change, verify representative mobile, tablet and desktop widths; keyboard focus; reduced motion; loading, empty and error states; and role-specific visibility. Do not add a dependency unless it solves a concrete product need.
