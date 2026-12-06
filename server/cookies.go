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

func tokenCookie(roomID string, team engine.Team, value string, secure bool) *http.Cookie {
	return newTokenCookie(roomID, team, value, secure, 0)
}

func expiredTokenCookie(roomID string, team engine.Team, secure bool) *http.Cookie {
	return newTokenCookie(roomID, team, "", secure, -1)
}

func newTokenCookie(roomID string, team engine.Team, value string, secure bool, maxAge int) *http.Cookie {
	cookie := &http.Cookie{
		Name:     tokenCookieName(team),
		Value:    value,
		Path:     roomCookiePath(roomID),
		MaxAge:   maxAge,
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   true,
	}
	cookie.Secure = secure
	return cookie
}

func (h *Handler) tokenCookies(roomID string, tokens room.HeldTokens) []*http.Cookie {
	return []*http.Cookie{
		tokenCookie(roomID, engine.Team1, tokens[0], h.secureCookies),
		tokenCookie(roomID, engine.Team2, tokens[1], h.secureCookies),
	}
}

func (h *Handler) expiredTokenCookies(roomID string) []*http.Cookie {
	return []*http.Cookie{
		expiredTokenCookie(roomID, engine.Team1, h.secureCookies),
		expiredTokenCookie(roomID, engine.Team2, h.secureCookies),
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
