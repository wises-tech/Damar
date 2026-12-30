def sieve_primes(n: int) -> list[int]:
    """Kembalikan daftar semua bilangan prima <= n (Sieve of Eratosthenes)."""
    if n < 2:
        return []
    is_prime = bytearray(b"\x01") * (n + 1)
    is_prime[0] = is_prime[1] = 0
    limit = int(n ** 0.5)
    for p in range(2, limit + 1):
        if is_prime[p]:
            start = p * p
            # tandai semua kelipatan p mulai dari p*p sebagai bukan prima
            is_prime[start:n + 1:p] = bytearray(len(range(start, n + 1, p)))
    return [i for i in range(2, n + 1) if is_prime[i]]


if __name__ == "__main__":
    assert sieve_primes(0) == []
    assert sieve_primes(1) == []
    assert sieve_primes(2) == [2]
    assert sieve_primes(10) == [2, 3, 5, 7]
    assert sieve_primes(30) == [2, 3, 5, 7, 11, 13, 17, 19, 23, 29]
    assert len(sieve_primes(1000)) == 168
    assert len(sieve_primes(100000)) == 9592
    print(sieve_primes(50))
    print("1000:", len(sieve_primes(1000)), "primes")
    print("100000:", len(sieve_primes(100000)), "primes")
    print("OK")
