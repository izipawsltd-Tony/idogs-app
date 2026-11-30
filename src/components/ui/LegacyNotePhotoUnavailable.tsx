// IGV1-PRIVATE-CONTAINMENT-01: stands in for a legacy private Timeline
// note photo without loading or linking its URL (see noteStoryEvent).
export default function LegacyNotePhotoUnavailable() {
  return (
    <div style={{
      background: 'var(--sand)', borderRadius: 8, marginBottom: 10,
      padding: '12px 16px', fontSize: 12, color: 'var(--mid)',
    }}>
      🔒 Photo temporarily unavailable
    </div>
  )
}
