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

func tokenCookies(roomID string, tokens room.HeldTokens) []*http.Cookie {
	return []*http.Cookie{
		newTokenCookie(roomID, engine.Team1, tokens[0], 0),
		newTokenCookie(roomID, engine.Team2, tokens[1], 0),
	}
}

func expiredTokenCookies(roomID string) []*http.Cookie {
	return []*http.Cookie{
		newTokenCookie(roomID, engine.Team1, "", -1),
		newTokenCookie(roomID, engine.Team2, "", -1),
	}
}

func setCookies(w http.ResponseWriter, cookies []*http.Cookie) {
	for _, cookie := range cookies {
		http.SetCookie(w, cookie)
	}
}

type createMatchWithCookies struct {
	api.CreateMatchResponseObject
	cookies []*http.Cookie
}

func (r createMatchWithCookies) VisitCreateMatchResponse(w http.ResponseWriter) error {
	setCookies(w, r.cookies)
	return r.CreateMatchResponseObject.VisitCreateMatchResponse(w)
}

type rematchWithCookies struct {
	api.RematchResponseObject
	cookies []*http.Cookie
}

func (r rematchWithCookies) VisitRematchResponse(w http.ResponseWriter) error {
	setCookies(w, r.cookies)
	return r.RematchResponseObject.VisitRematchResponse(w)
}

type deleteMatchWithCookies struct {
	api.DeleteMatchResponseObject
	cookies []*http.Cookie
}

func (r deleteMatchWithCookies) VisitDeleteMatchResponse(w http.ResponseWriter) error {
	setCookies(w, r.cookies)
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
