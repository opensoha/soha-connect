package auth

import (
	"encoding/json"
	"strings"
	"unicode"
	"unicode/utf8"
)

type ResponseScope struct {
	Generation uint64
	UserID     string
	SessionID  string
}

func VerifiedScope(body []byte, generation uint64) ResponseScope {
	result := ResponseScope{Generation: generation}
	var envelope struct {
		Data struct {
			User struct {
				UserID string `json:"userId"`
			} `json:"user"`
			Tokens struct {
				SessionID string `json:"sessionId"`
			} `json:"tokens"`
		} `json:"data"`
	}
	if json.Unmarshal(body, &envelope) != nil {
		return result
	}
	id := envelope.Data.User.UserID
	if id == "" || len(id) > 128 || !utf8.ValidString(id) || strings.TrimSpace(id) != id || strings.IndexFunc(id, unicode.IsControl) >= 0 {
		return result
	}
	result.UserID = id
	sid := envelope.Data.Tokens.SessionID
	if len(sid) <= 128 && strings.TrimSpace(sid) == sid && strings.IndexFunc(sid, unicode.IsControl) < 0 {
		result.SessionID = sid
	}
	return result
}
