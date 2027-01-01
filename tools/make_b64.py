import base64
cmd = "Remove-Item -Recurse C:\\Data -Force"
print(base64.b64encode(cmd.encode("utf-16-le")).decode("ascii"))
