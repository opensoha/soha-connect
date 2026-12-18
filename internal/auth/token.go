package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
)

func NewRequestID() string {
	token, err := RandomToken(12)
	if err != nil {
		return "unavailable"
	}
	return token
}

func RandomToken(size int) (string, error) {
	buffer := make([]byte, size)
	if _, err := rand.Read(buffer); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buffer), nil
}

func ConstantTimeEqual(left string, right string) bool {
	if len(left) != len(right) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(left), []byte(right)) == 1
}
