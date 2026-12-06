package server

import (
	"bomb-srpg/engine"
	"bomb-srpg/room"
	"bomb-srpg/server/api"
	"context"
	"fmt"
	"net/http"
)

func roomCookiePath(roomID string) string {
	return "/api/match-rooms/" + roomID
}

func tokenCookieName(team engine.Team) string {
	return fmt.Sprintf("team%d-token", team)
}

func newTokenCookie(roomID string, team engine.Team, value string, maxAge int) *http.Cookie {
	return &http.Cookie{
		Name:     tokenCookieName(team),
		Value:    value,
		Path:     roomCookiePath(roomID),
		MaxAge:   maxAge,
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   true,
	}
}

type tokenCookies struct {
	roomID string
	tokens room.HeldTokens
	maxAge int
}

func issuedTokenCookies(roomID string, tokens room.HeldTokens) tokenCookies {
	return tokenCookies{roomID: roomID, tokens: tokens}
}

func expiredTokenCookies(roomID string) tokenCookies {
	return tokenCookies{roomID: roomID, maxAge: -1}
}

func (c tokenCookies) set(w http.ResponseWriter) {
	for i, value := range c.tokens {
		http.SetCookie(w, newTokenCookie(c.roomID, engine.Team1+engine.Team(i), value, c.maxAge))
	}
}

type createMatchWithCookies struct {
	api.CreateMatchResponseObject
	cookies tokenCookies
}

func (r createMatchWithCookies) VisitCreateMatchResponse(w http.ResponseWriter) error {
	r.cookies.set(w)
	return r.CreateMatchResponseObject.VisitCreateMatchResponse(w)
}

type rematchWithCookies struct {
	api.RematchResponseObject
	cookies tokenCookies
}

func (r rematchWithCookies) VisitRematchResponse(w http.ResponseWriter) error {
	r.cookies.set(w)
	return r.RematchResponseObject.VisitRematchResponse(w)
}

type deleteMatchWithCookies struct {
	api.DeleteMatchResponseObject
	cookies tokenCookies
}

func (r deleteMatchWithCookies) VisitDeleteMatchResponse(w http.ResponseWriter) error {
	r.cookies.set(w)
	return r.DeleteMatchResponseObject.VisitDeleteMatchResponse(w)
}

type heldTokensKey struct{}

func (h *Handler) withTokens(next api.StrictHandlerFunc, _ string) api.StrictHandlerFunc {
	return func(ctx context.Context, w http.ResponseWriter, r *http.Request, request any) (any, error) {
		var held room.HeldTokens
		for i := range held {
			if cookie, err := r.Cookie(tokenCookieName(engine.Team1 + engine.Team(i))); err == nil {
				held[i] = cookie.Value
			}
		}
		return next(context.WithValue(ctx, heldTokensKey{}, held), w, r, request)
	}
}

func heldTokens(ctx context.Context) (room.HeldTokens, error) {
	held, ok := ctx.Value(heldTokensKey{}).(room.HeldTokens)
	if !ok || held == (room.HeldTokens{}) {
		return room.HeldTokens{}, room.ErrInvalidToken
	}
	return held, nil
}
