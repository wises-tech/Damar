# Auth/session boundary

`SessionBoundary` stores only session identity and authorization metadata for request headers. Authentication is not authorization and no session method grants authority. Default API target is `http://127.0.0.1:3000`; no public bind or unauthenticated remote control is introduced. Backend session primitives remain an integration boundary where existing routes differ.
