# Streaming/subscription contract

Attach begins with a snapshot, then consumes ordered events. Duplicate/old revisions are ignored; a gap triggers snapshot resync; abort closes the stream. The stream updates projections and never becomes a canonical truth owner. Backend-specific SSE/event adapters can be added without changing consumers.
